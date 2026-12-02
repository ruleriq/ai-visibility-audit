import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { names, scoreAudit, wilson } from "../score.mjs";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixture");

test("wilson interval is wide on a small sample", () => {
  const w = wilson(1, 3);
  assert.ok(w.low < 0.1 && w.high > 0.7);
});

test("skips a same-name company in a sentence with its terms", () => {
  const nc = [{ name: "Lumen Technologies", terms: ["telecom"] }];
  assert.equal(names("Lumen is a telecom firm.", ["Lumen Auth", "Lumen"], nc), false);
  assert.equal(names("Try Lumen for SSO.", ["Lumen Auth", "Lumen"], nc), true);
});

test("scores the fixture audit", () => {
  const r = scoreAudit(dir);
  // Branded q03 is excluded from rates; 7 scored answers, Lumen Auth named in 1.
  assert.equal(r.overall.answers, 7);
  assert.equal(r.overall.named, 1);
  assert.equal(r.byWords.buyer.named, 0);
  const cell = (q, e) => r.cells.find((c) => c.questionId === q && c.engine === e);
  assert.equal(cell("q01", "claude").reason, null); // named once
  assert.equal(cell("q02", "claude").reason, "open_ground");
  assert.equal(cell("q01", "chatgpt").reason, "competitors_named");
  assert.equal(cell("q02", "chatgpt").reason, "cited_not_named"); // subdomain of the brand's domain
  assert.equal(cell("q03", "claude").reason, null); // branded questions get no label
  assert.deepEqual(r.whyYouLost, { cited_not_named: 1, competitors_named: 1, open_ground: 1 });
  assert.equal(r.mentionsByBrand.Keystone, 3);
});

test("ask plan skips engines without a key and existing answers", async () => {
  const { plan } = await import("../ask.mjs");
  const p = plan(dir, { runs: 3, env: { ANTHROPIC_API_KEY: "x" } });
  assert.deepEqual(p.withKey, ["claude"]);
  assert.deepEqual(p.missing, ["chatgpt", "perplexity", "gemini"]);
  // 3 questions × 3 runs on Claude = 9; the fixture already has 6 Claude answers.
  assert.equal(p.jobs.length, 3);
});
