import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareCounts,
  compareRunFiles,
  main,
  parseCount,
  parseRunData,
  renderMarkdown,
  wilson,
} from "../diff.mjs";

test("wilson interval is wide on a small sample", () => {
  const interval = wilson(1, 3);
  assert.ok(interval.low < 0.1 && interval.high > 0.7);
});

test("8/25 to 11/25 is inside run-to-run noise", () => {
  const result = compareCounts(parseCount("8/25"), parseCount("11/25"));
  assert.equal(result.verdict, "no real change");
  assert.equal(result.delta, 12);
  assert.ok(result.threshold > 20 && result.threshold < 23);
  assert.ok(result.before.low < result.before.rate && result.before.rate < result.before.high);
});

test("a large move in either direction is real", () => {
  const up = compareCounts(parseCount("8/25"), parseCount("20/25"));
  assert.equal(up.verdict, "up");
  assert.ok(up.delta > up.threshold);

  const down = compareCounts(parseCount("20/25"), parseCount("8/25"));
  assert.equal(down.verdict, "down");
  assert.ok(down.delta < -down.threshold);
});

test("parses JSON rows, cells, answers and CSV", () => {
  const rows = [
    { engine: "chatgpt", promptId: "q1", runs: 3, named: 1 },
    { engine: "chatgpt", promptId: "q2", runs: 3, named: 2 },
  ];
  assert.equal(parseRunData(rows).reduce((sum, row) => sum + row.hits, 0), 3);
  assert.equal(parseRunData({ cells: rows }).length, 2);
  assert.equal(parseRunData({ answers: [{ named: true }, { named: false }] })[0].runs, 1);

  const csv = "engine,promptId,runs,named\nchatgpt,q1,3,1\nchatgpt,q2,3,2\n";
  const parsed = parseRunData(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].hits, 2);
});

test("compareRunFiles aggregates by engine and keeps the overall verdict", () => {
  const before = JSON.stringify([
    { engine: "chatgpt", promptId: "q1", runs: 50, named: 10 },
    { engine: "claude", promptId: "q1", runs: 50, named: 10 },
  ]);
  const after = "engine,promptId,runs,named\nchatgpt,q1,50,15\nclaude,q1,50,15\n";
  const result = compareRunFiles(before, after);
  assert.equal(result.overall.before.hits, 20);
  assert.equal(result.overall.after.hits, 30);
  assert.equal(result.engines.length, 2);
  assert.equal(result.engines.find((row) => row.engine === "chatgpt").verdict, "no real change");
});

test("renders a paste-ready table with no em-dashes", () => {
  const result = { overall: compareCounts(parseCount("8/25"), parseCount("11/25")), engines: [] };
  const markdown = renderMarkdown(result, { beforeSource: "before", afterSource: "after" });
  assert.match(markdown, /\| Before \| 8 \| 25 \| 32.0% \|/);
  assert.match(markdown, /Verdict: no real change/);
  assert.doesNotMatch(markdown, /—/);
});

test("main prints JSON for two counts", async () => {
  let out = "";
  const code = await main(["--before-hits", "8/25", "--after-hits", "11/25", "--json"], {
    stdout: { write: (chunk) => (out += chunk) },
    stderr: { write: () => {} },
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.overall.verdict, "no real change");
});

test("main rejects mixing counts and files", async () => {
  let err = "";
  const code = await main(["--before-hits", "8/25", "--after", "after.json"], {
    stdout: { write: () => {} },
    stderr: { write: (chunk) => (err += chunk) },
  });
  assert.equal(code, 1);
  assert.match(err, /both --before-hits and --after-hits/);
});

test("a results.json drops questions listed under excludedQuestions", async () => {
  const { parseRunData } = await import("../diff.mjs");
  const rows = parseRunData({
    excludedQuestions: ["q3"],
    answers: [
      { questionId: "q1", engine: "claude", named: true },
      { questionId: "q3", engine: "claude", named: true },
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].promptId, "q1");
});

test("matches the shared vectors", async () => {
  const fs = await import("node:fs");
  const v = JSON.parse(fs.readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
  for (const c of v.compareCounts) {
    const r = compareCounts(parseCount(c.before), parseCount(c.after));
    assert.equal(r.verdict, c.verdict, `${c.before} to ${c.after}`);
    if (c.delta !== undefined) assert.equal(r.delta, c.delta);
  }
});

// Ten questions on two engines, three runs each. An answer agrees with its question, so 60 answers are really
// about 20 independent observations.
function correlatedAnswers(namedQuestions) {
  const answers = [];
  for (let q = 1; q <= 10; q += 1) {
    for (const engine of ["chatgpt", "claude"]) {
      for (let run = 1; run <= 3; run += 1) answers.push({ questionId: `q${q}`, engine, run, named: q <= namedQuestions });
    }
  }
  return answers;
}

test("files with per-answer detail use the audit skill's clustered method", async () => {
  const { compareResults, clusteredRate } = await import("../../../ai-visibility-audit/scripts/score.mjs");
  const before = { answers: correlatedAnswers(3) };
  const after = { answers: correlatedAnswers(5) };
  const result = compareRunFiles(JSON.stringify(before), JSON.stringify(after));
  assert.equal(result.method, "clustered");
  assert.match(result.methodNote, /clustered bootstrap/);
  assert.equal(result.overall.before.hits, 18);
  assert.equal(result.overall.before.runs, 60);
  assert.equal(result.engines.length, 2);

  // Same numbers as the audit skill's own --compare on the same answers.
  const side = (answers) => ({
    answers,
    overall: clusteredRate(answers),
    byEngine: Object.fromEntries(["chatgpt", "claude"].map((e) => [e, clusteredRate(answers.filter((a) => a.engine === e))])),
  });
  const expected = compareResults(side(before.answers), side(after.answers));
  assert.equal(result.overall.delta, expected.overall.delta);
  assert.equal(result.overall.threshold, expected.overall.threshold);
  assert.equal(result.overall.verdict, expected.overall.verdict);
});

test("a move the independent-answers range calls real is noise once answers are clustered", () => {
  const before = { answers: correlatedAnswers(3) };
  const after = { answers: correlatedAnswers(5) };
  const plain = compareCounts({ hits: 18, runs: 60 }, { hits: 30, runs: 60 });
  assert.equal(plain.verdict, "up");
  const clustered = compareRunFiles(JSON.stringify(before), JSON.stringify(after));
  assert.equal(clustered.overall.verdict, "no real change");
  assert.ok(clustered.overall.threshold > plain.threshold);
});

test("per-answer CSV also uses the clustered method", () => {
  const csv = (answers) => ["question,engine,run,named", ...answers.map((a) => `${a.questionId},${a.engine},${a.run},${a.named}`)].join("\n");
  const result = compareRunFiles(csv(correlatedAnswers(3)), csv(correlatedAnswers(5)));
  assert.equal(result.method, "clustered");
});

test("aggregate counts and plain counts stay on Wilson and say answers are assumed independent", () => {
  const rows = (n) => JSON.stringify([{ engine: "chatgpt", promptId: "q1", runs: 50, named: n }]);
  const result = compareRunFiles(rows(10), rows(15));
  assert.equal(result.method, "independent");
  const markdown = renderMarkdown(result);
  assert.match(markdown, /assuming every answer is independent/);
  assert.match(markdown, /assumes every answer is independent/);

  const counts = renderMarkdown({ method: "independent", overall: compareCounts(parseCount("8/25"), parseCount("11/25")), engines: [] });
  assert.match(counts, /assuming every answer is independent/);
});

test("clustered output names its method and has no em-dashes", () => {
  const result = compareRunFiles(JSON.stringify({ answers: correlatedAnswers(3) }), JSON.stringify({ answers: correlatedAnswers(5) }));
  const markdown = renderMarkdown(result);
  assert.match(markdown, /Method: clustered bootstrap/);
  assert.doesNotMatch(markdown, /assumes every answer is independent/);
  assert.doesNotMatch(markdown, /—/);
});

test("one file with detail and one without falls back to counts with a warning", () => {
  const detailed = JSON.stringify({ answers: correlatedAnswers(3) });
  const aggregated = JSON.stringify([{ engine: "chatgpt", promptId: "q1", runs: 60, named: 30 }]);
  const result = compareRunFiles(detailed, aggregated);
  assert.equal(result.method, "independent");
  assert.match(result.warnings.join(" "), /per-answer detail/);
});
