#!/usr/bin/env node
// Margin-of-error check for AI visibility counts. Zero dependencies, Node 20.6+.
//
//   node diff.mjs --before-hits 8/25 --after-hits 11/25 [--json]
//   node diff.mjs --before before.json --after after.csv [--json]
//
// Counts only: it treats every answer as an independent observation (90% Wilson interval) and applies the
// combined-margin rule RulerIQ's Score uses (a move counts only when it is larger than the two margins combined).
// That makes its range narrower than the audit skill's, which resamples question x engine cells because the runs of
// one question are closely related. For two audit folders use `score.mjs --compare old/results.json new/results.json`
// in the ai-visibility-audit skill. No AI model, no network.

import fs from "node:fs";

export const Z90 = 1.6449;
const round1 = (value) => Math.round(value * 10) / 10;

/** 90% Wilson score interval. Returns rates in 0..1. */
export function wilson(hits, runs, z = Z90) {
  if (runs <= 0) return { rate: 0, low: 0, high: 0 };
  const p = hits / runs;
  const denominator = 1 + (z * z) / runs;
  const center = (p + (z * z) / (2 * runs)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / runs + (z * z) / (4 * runs * runs))) / denominator;
  return { rate: p, low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** Same rule as packages/engine/src/score/score.ts. */
export function compareScores(prev, curr) {
  const delta = round1(curr.score - prev.score);
  const threshold = round1(Math.sqrt(prev.band ** 2 + curr.band ** 2));
  const label = Math.abs(delta) <= threshold ? "no real change" : delta > 0 ? "up" : "down";
  return { delta, threshold, label };
}

export function parseCount(value) {
  const match = String(value).trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) throw new Error(`Expected a count like 8/25, got ${JSON.stringify(value)}.`);
  return normalizeCount({ hits: Number(match[1]), runs: Number(match[2]) });
}

function normalizeCount(count) {
  const hits = Number(count.hits);
  const runs = Number(count.runs);
  if (!Number.isInteger(hits) || !Number.isInteger(runs) || runs <= 0 || hits < 0 || hits > runs) {
    throw new Error(`Expected whole hits between 0 and the number of runs, got ${count.hits}/${count.runs}.`);
  }
  return { hits, runs };
}

function normalizeKey(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function lowerKeys(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [normalizeKey(key), value]));
}

const HIT_KEYS = ["hits", "named", "count", "mentions", "value"];
const RUN_KEYS = ["runs", "total", "n", "answers", "samples"];
const ENGINE_KEYS = ["engine", "model", "platform"];
const PROMPT_KEYS = ["promptid", "questionid", "id", "prompt"];

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== "") return row[key];
  }
  return undefined;
}

function normalizeRow(raw) {
  const row = lowerKeys(raw);
  const engine = pick(row, ENGINE_KEYS);
  const promptId = pick(row, PROMPT_KEYS);

  const named = row.named;
  if (typeof named === "boolean" || named === "true" || named === "false") {
    return {
      hits: named === true || named === "true" ? 1 : 0,
      runs: 1,
      engine: engine === undefined ? "all" : String(engine),
      promptId: promptId === undefined ? null : String(promptId),
    };
  }

  const hits = Number(pick(row, HIT_KEYS));
  const runs = Number(pick(row, RUN_KEYS));
  if (!Number.isInteger(hits) || !Number.isInteger(runs) || runs <= 0 || hits < 0 || hits > runs) {
    throw new Error(
      `Each row needs whole hits and runs (0 <= hits <= runs). Got hits=${pick(row, HIT_KEYS)}, runs=${pick(row, RUN_KEYS)}.`,
    );
  }
  return {
    hits,
    runs,
    engine: engine === undefined ? "all" : String(engine),
    promptId: promptId === undefined ? null : String(promptId),
  };
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

function parseCsv(text) {
  const lines = String(text)
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (lines.length < 2) throw new Error("CSV needs a header and at least one row.");
  const header = parseCsvLine(lines[0]).map(normalizeKey);
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    const row = {};
    header.forEach((key, index) => {
      row[key] = cells[index];
    });
    return normalizeRow(row);
  });
}

/** Parse a JSON or CSV run file. Accepts a single count, rows, cells, results or answers. */
export function parseRunData(input, sourceName = "input") {
  let data;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new Error(`${sourceName} is empty.`);
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        data = JSON.parse(trimmed);
      } catch {
        throw new Error(`${sourceName} is not valid JSON.`);
      }
    } else {
      return parseCsv(input);
    }
  } else {
    data = input;
  }

  if (Array.isArray(data)) return data.map(normalizeRow);
  if (data && Array.isArray(data.answers)) {
    // A results.json from the audit skill lists questions that name the brand under excludedQuestions. The
    // audit scorer leaves them out of every rate, so leave them out here too.
    const excluded = new Set(Array.isArray(data.excludedQuestions) ? data.excludedQuestions.map(String) : []);
    return data.answers.filter((answer) => !excluded.has(String(answer.questionId))).map((answer) => normalizeRow({ runs: 1, ...answer }));
  }
  if (data && Array.isArray(data.cells)) return data.cells.map(normalizeRow);
  if (data && Array.isArray(data.results)) return data.results.map(normalizeRow);
  if (data && typeof data === "object") {
    const normalized = lowerKeys(data);
    if (pick(normalized, HIT_KEYS) !== undefined && pick(normalized, RUN_KEYS) !== undefined) {
      return [normalizeRow(data)];
    }
  }
  throw new Error(`${sourceName} has no counts. Use { hits, runs }, rows, cells, results or answers.`);
}

function aggregate(rows) {
  const overall = { hits: 0, runs: 0 };
  const engines = new Map();
  for (const row of rows) {
    overall.hits += row.hits;
    overall.runs += row.runs;
    const current = engines.get(row.engine) ?? { hits: 0, runs: 0 };
    current.hits += row.hits;
    current.runs += row.runs;
    engines.set(row.engine, current);
  }
  if (overall.runs === 0) throw new Error("No runs found.");
  return { overall, engines };
}

export function compareCounts(before, after) {
  const b = normalizeCount(before);
  const a = normalizeCount(after);
  const bInterval = wilson(b.hits, b.runs);
  const aInterval = wilson(a.hits, a.runs);
  const bBand = ((bInterval.high - bInterval.low) / 2) * 100;
  const aBand = ((aInterval.high - aInterval.low) / 2) * 100;
  const verdict = compareScores(
    { score: bInterval.rate * 100, band: bBand },
    { score: aInterval.rate * 100, band: aBand },
  );

  return {
    before: {
      hits: b.hits,
      runs: b.runs,
      rate: round1(bInterval.rate * 100),
      low: round1(bInterval.low * 100),
      high: round1(bInterval.high * 100),
    },
    after: {
      hits: a.hits,
      runs: a.runs,
      rate: round1(aInterval.rate * 100),
      low: round1(aInterval.low * 100),
      high: round1(aInterval.high * 100),
    },
    delta: verdict.delta,
    threshold: verdict.threshold,
    verdict: verdict.label,
  };
}

export function compareRunFiles(beforeInput, afterInput) {
  const before = aggregate(parseRunData(beforeInput, "Before"));
  const after = aggregate(parseRunData(afterInput, "After"));
  const overall = compareCounts(before.overall, after.overall);

  const engines = [];
  for (const engine of [...before.engines.keys()].filter((key) => after.engines.has(key)).sort()) {
    engines.push({ engine, ...compareCounts(before.engines.get(engine), after.engines.get(engine)) });
  }
  const onlyBefore = [...before.engines.keys()].filter((key) => !after.engines.has(key)).sort();
  const onlyAfter = [...after.engines.keys()].filter((key) => !before.engines.has(key)).sort();
  return { overall, engines, engineChanges: { onlyBefore, onlyAfter } };
}

const pct = (value) => `${value.toFixed(1)}%`;

export function renderMarkdown(result, { beforeSource = "before", afterSource = "after" } = {}) {
  const { overall, engines, engineChanges } = result;
  const direction =
    overall.verdict === "up" ? "up" : overall.verdict === "down" ? "down" : "no real change";
  const sign = overall.delta > 0 ? "+" : "";
  const verdictLine =
    direction === "no real change"
      ? `**Verdict: no real change.** The ${sign}${overall.delta.toFixed(1)} point move is inside the ±${overall.threshold.toFixed(1)} point combined margin of error for these samples.`
      : `**Verdict: ${direction}.** The ${sign}${overall.delta.toFixed(1)} point move is outside the ±${overall.threshold.toFixed(1)} point combined margin of error.`;

  const engineTable = engines.length
    ? [
        "### By engine",
        "",
        "| Engine | Before | After | Change | Verdict |",
        "|---|---|---|---|---|",
        ...engines.map(
          (row) =>
            `| ${row.engine} | ${row.before.hits}/${row.before.runs} (${pct(row.before.rate)}) | ${row.after.hits}/${row.after.runs} (${pct(row.after.rate)}) | ${row.delta > 0 ? "+" : ""}${row.delta.toFixed(1)} pts | ${row.verdict} |`,
        ),
      ]
    : [];

  const meaning =
    direction === "no real change"
      ? "Do not report this as a win or a loss. The two 90% intervals are wide and overlap. Add runs or questions before drawing a conclusion, and keep the question set, engines and model the same."
      : "The move clears the run-to-run margin for this sample. Before acting, check that the question set, engines and model did not change between the two checks.";

  return [
    "## AI visibility change check",
    "",
    `Before: ${beforeSource}`,
    `After: ${afterSource}`,
    "",
    "| | Named | Runs | Rate | 90% range |",
    "|---|---|---|---|---|",
    `| Before | ${overall.before.hits} | ${overall.before.runs} | ${pct(overall.before.rate)} | ${pct(overall.before.low)} - ${pct(overall.before.high)} |`,
    `| After | ${overall.after.hits} | ${overall.after.runs} | ${pct(overall.after.rate)} | ${pct(overall.after.low)} - ${pct(overall.after.high)} |`,
    "",
    verdictLine,
    "",
    meaning,
    "",
    ...engineTable,
    ...(engineTable.length ? [""] : []),
    ...(engineChanges && (engineChanges.onlyBefore.length || engineChanges.onlyAfter.length)
      ? [
          `Engines only in one file and not compared: ${[
            ...engineChanges.onlyBefore.map((engine) => `${engine} (before)`),
            ...engineChanges.onlyAfter.map((engine) => `${engine} (after)`),
          ].join(", ")}. Use the same engines on both sides before interpreting the move.`,
          "",
        ]
      : []),
    "### Limits",
    "",
    "- These are 90% intervals, not guarantees. About 1 in 10 intervals from the same process would miss the true value.",
    "- More runs and more questions narrow the band. Repeating the same small sample does not.",
    "- A real move in mentions is not proof of a move in revenue, pipeline or citations.",
    "",
    "For recurring checks with history, model-drift notes and cited-URL changes, see https://ruleriq.com/mcp.",
    "",
  ].join("\n");
}

function usage() {
  return [
    "Usage: node diff.mjs --before-hits 8/25 --after-hits 11/25 [--json]",
    "       node diff.mjs --before before.json --after after.csv [--json]",
    "",
    "Computes 90% confidence intervals and says whether the move is up, down or no real change.",
    "No AI model, no network, no dependencies.",
  ].join("\n");
}

export function parseArgs(argv) {
  const args = { json: false, help: false, beforeHits: null, afterHits: null, before: null, after: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--json") args.json = true;
    else if (["--before-hits", "--after-hits", "--before", "--after"].includes(arg)) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value.`);
      i += 1;
      if (arg === "--before-hits") args.beforeHits = value;
      else if (arg === "--after-hits") args.afterHits = value;
      else if (arg === "--before") args.before = value;
      else args.after = value;
    } else if (arg.startsWith("--before-hits=")) args.beforeHits = arg.slice(14);
    else if (arg.startsWith("--after-hits=")) args.afterHits = arg.slice(13);
    else if (arg.startsWith("--before=")) args.before = arg.slice(9);
    else if (arg.startsWith("--after=")) args.after = arg.slice(8);
    else throw new Error(`Unknown option ${arg}.`);
  }
  return args;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  if (args.help) {
    stdout.write(`${usage()}\n`);
    return 0;
  }
  if ((!args.beforeHits && !args.before) || (!args.afterHits && !args.after)) {
    stderr.write(`${usage()}\n`);
    return 1;
  }
  if (args.beforeHits && args.before) {
    stderr.write("Use --before-hits or --before, not both.\n");
    return 1;
  }
  if (args.afterHits && args.after) {
    stderr.write("Use --after-hits or --after, not both.\n");
    return 1;
  }
  if (Boolean(args.beforeHits) !== Boolean(args.afterHits)) {
    stderr.write("Use both --before-hits and --after-hits, or two files.\n");
    return 1;
  }
  if (Boolean(args.before) !== Boolean(args.after)) {
    stderr.write("Use both --before and --after, or two counts.\n");
    return 1;
  }

  try {
    let result;
    let beforeSource;
    let afterSource;
    if (args.beforeHits) {
      beforeSource = args.beforeHits;
      afterSource = args.afterHits;
      result = {
        overall: compareCounts(parseCount(args.beforeHits), parseCount(args.afterHits)),
        engines: [],
        engineChanges: { onlyBefore: [], onlyAfter: [] },
      };
    } else {
      beforeSource = args.before;
      afterSource = args.after;
      result = compareRunFiles(fs.readFileSync(args.before, "utf8"), fs.readFileSync(args.after, "utf8"));
    }

    if (args.json) stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else stdout.write(renderMarkdown(result, { beforeSource, afterSource }));
    return 0;
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (process.argv[1]?.endsWith("diff.mjs")) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
