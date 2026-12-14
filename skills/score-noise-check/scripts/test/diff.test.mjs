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
