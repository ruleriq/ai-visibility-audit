#!/usr/bin/env node
// Compares two `npx ruleriq-readability <url> --json` results (before and after the fixes) and writes the pull
// request body. Zero dependencies, Node 20.6+. No network, no AI model, no git: the agent makes the branch and
// the commits after the user says yes; this only reads two JSON files.
//
//   node pr-body.mjs --before before.json --after after.json [--fix "Allow OAI-SearchBot in robots.txt"]...
//                    [--audit-dir audit] [--url https://example.com] [--json]
//
// The readability score is Agent Readiness (can crawlers read the site), not how often AI names the brand. The PR
// body says so, and says how to check the part that matters: rerun the same audit questions and compare.

import fs from "node:fs";
import path from "node:path";

export function readResult(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!data || typeof data.score !== "number" || !Array.isArray(data.checks)) {
    throw new Error(`${file} is not a ruleriq-readability --json result (needs score and checks).`);
  }
  return data;
}

/** Per-check movement. A check "fixed" went from failing to passing; "regressed" is the reverse. */
export function compareReadability(before, after) {
  const prev = new Map(before.checks.map((c) => [c.id, c]));
  const rows = after.checks.map((c) => {
    const b = prev.get(c.id);
    const status = !b ? "new" : !b.passed && c.passed ? "fixed" : b.passed && !c.passed ? "regressed" : c.passed ? "still passing" : "still failing";
    return { id: c.id, label: c.label, beforePoints: b?.points ?? null, afterPoints: c.points, max: c.max, status, detail: c.detail, fix: c.passed ? undefined : c.fix };
  });
  return {
    beforeScore: before.score,
    afterScore: after.score,
    delta: after.score - before.score,
    rows,
    fixed: rows.filter((r) => r.status === "fixed").map((r) => r.id),
    regressed: rows.filter((r) => r.status === "regressed").map((r) => r.id),
    stillFailing: rows.filter((r) => r.status === "still failing").map((r) => r.id),
  };
}

export function rerunAdvice(cmp) {
  if (cmp.regressed.length) return "Do not rerun the audit yet. A check got worse. Fix that first.";
  if (cmp.stillFailing.length && !cmp.fixed.length) return "Nothing the readability check measures improved, so a rerun would show the same site to the engines. Fix a failing check first.";
  return "Rerun the audit after the change is live on the real site (not a preview) and engines have had time to fetch it again. That is days to weeks and varies by engine, so I cannot give an exact date. Use the same questions, the same engines and the same number of runs, then compare with the score-noise-check skill before calling it a win.";
}

const cell = (n) => (n === null ? "-" : String(n));

export function renderPrBody({ cmp, fixes = [], url, auditSummary }) {
  const lines = ["## What this changes", ""];
  if (fixes.length) fixes.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
  else lines.push("(List the fixes applied.)");
  lines.push("", `## Site readability${url ? ` (${url})` : ""}`, "", `Agent Readiness score: ${cmp.beforeScore} before, ${cmp.afterScore} after (${cmp.delta >= 0 ? "+" : ""}${cmp.delta} of 100).`, "", "| Check | Before | After | Result |", "|---|---|---|---|");
  for (const r of cmp.rows) lines.push(`| ${r.label} | ${cell(r.beforePoints)}/${r.max} | ${r.afterPoints}/${r.max} | ${r.status} |`);
  const open = cmp.rows.filter((r) => r.fix);
  if (open.length) {
    lines.push("", "Still open:", "");
    for (const r of open) lines.push(`- ${r.label}: ${r.fix}`);
  }
  if (auditSummary) lines.push("", "## Why these fixes", "", auditSummary);
  lines.push(
    "",
    "## What this does not show",
    "",
    "- The readability score is a check that crawlers can read the site. It is not how often ChatGPT, Perplexity, Gemini or Claude name the brand, and a higher number does not promise a change in answers.",
    "- The real test is a rerun of the same audit questions on the same engines after this is live, compared inside the run-to-run margin of error.",
    "",
    "## Rerun",
    "",
    rerunAdvice(cmp),
    "",
  );
  return lines.join("\n");
}

function auditSummaryOf(dir) {
  const file = path.join(dir, "results.json");
  if (!fs.existsSync(file)) return undefined;
  const r = JSON.parse(fs.readFileSync(file, "utf8"));
  const o = r.overall;
  if (!o || !o.answers) return undefined;
  const pct = (x) => `${Math.round(x * 100)}%`;
  return `The audit found ${r.brand} named in ${o.named} of ${o.answers} scored answers (${pct(o.rate)}, likely ${pct(o.low)}-${pct(o.high)} at 90%). Rerun against this baseline.`;
}

export function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const fixes = argv.flatMap((a, i) => (a === "--fix" && argv[i + 1] ? [argv[i + 1]] : []));
  if (!flag("--before") || !flag("--after")) {
    io.stderr.write('Usage: node pr-body.mjs --before before.json --after after.json [--fix "text"]... [--audit-dir audit] [--url https://example.com] [--json]\n');
    return 1;
  }
  try {
    const cmp = compareReadability(readResult(flag("--before")), readResult(flag("--after")));
    const auditSummary = flag("--audit-dir") ? auditSummaryOf(flag("--audit-dir")) : undefined;
    io.stdout.write(argv.includes("--json") ? JSON.stringify({ ...cmp, rerun: rerunAdvice(cmp) }, null, 2) + "\n" : renderPrBody({ cmp, fixes, url: flag("--url"), auditSummary }));
    return 0;
  } catch (err) {
    io.stderr.write(`${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("pr-body.mjs")) {
  process.exitCode = main(process.argv.slice(2));
}
