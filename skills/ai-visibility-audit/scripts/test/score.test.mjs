import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { COMMON_WORDS, compareResults, names, sampleSnippets, scoreAudit, wilson } from "../score.mjs";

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

test("a question that names the brand is not scored, even when it isn't marked branded", async () => {
  const { questionNamesBrand } = await import("../score.mjs");
  const brand = { brand: "Lumen Auth", aliases: ["Lumen"], domain: "lumenauth.dev", competitors: { Keystone: {} } };
  assert.equal(questionNamesBrand({ kind: "comparison", text: "Lumen Auth vs Keystone: which should I choose?" }, brand), true);
  assert.equal(questionNamesBrand({ text: "Is lumen a good alternative to Keystone?" }, brand), true);
  assert.equal(questionNamesBrand({ text: "Best alternatives to Keystone in 2026" }, brand), false);
});

test("a brand name that is an ordinary word only counts when used as a name", () => {
  assert.equal(names("Onboarding is a linear process for most teams.", ["Linear"]), false);
  assert.equal(names("Most teams follow a Linear Algebra course first.", ["Linear"]), false);
  assert.equal(names("For issue tracking, try Linear or Jira.", ["Linear"]), true);
  assert.equal(names("Linear is a popular issue tracker.", ["Linear"]), true);
  assert.equal(names("1. **Linear**: fast issue tracking", ["Linear"]), true);
  // brand.json can switch it off for a coined name that happens to be in the list.
  assert.equal(names("a linear process", ["Linear"], [], { ambiguous: false }), true);
});

test("the 90% range treats runs of one question as related, so it is wider than a per-answer Wilson", async () => {
  const { clusteredRate } = await import("../score.mjs");
  // 10 questions x 3 runs on one engine: named on every run of 3 questions, never on the other 7.
  const answers = [];
  for (let q = 0; q < 10; q++) for (let r = 0; r < 3; r++) answers.push({ questionId: `q${q}`, engine: "claude", named: q < 3 });
  const c = clusteredRate(answers);
  const w = wilson(9, 30);
  assert.equal(c.named, 9);
  assert.ok(c.high - c.low > w.high - w.low, `clustered ${c.low}-${c.high} vs wilson ${w.low}-${w.high}`);
  // Every answer agrees: the range falls back to a Wilson over cells, not a zero-width band.
  const none = clusteredRate(answers.map((a) => ({ ...a, named: false })));
  assert.equal(none.low, 0);
  assert.ok(none.high > 0.15);
});

// Only in the RulerIQ monorepo: the public plugin repo has no packages/ folder, so the check skips there.
const HOSTED_WORDS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../../../packages/engine/src/parse/commonWords.ts");
test("COMMON_WORDS matches packages/engine/src/parse/commonWords.ts", { skip: !fs.existsSync(HOSTED_WORDS) && "monorepo only" }, () => {
  const ts = fs.readFileSync(HOSTED_WORDS, "utf8");
  const body = ts.match(/const WORDS = `([\s\S]*?)`/)[1];
  const hosted = new Set(body.split(/\s+/).filter(Boolean));
  assert.deepEqual([...COMMON_WORDS].sort(), [...hosted].sort());
});

test("compareResults uses the combined margin and flags a different question set", () => {
  const mk = (named, answers, low, high, ids) => ({
    overall: { named, answers, rate: named / answers, low, high },
    byEngine: { claude: { named, answers, rate: named / answers, low, high } },
    excludedQuestions: [],
    answers: ids.map((questionId) => ({ questionId })),
  });
  const a = mk(6, 30, 0.1, 0.32, ["q1", "q2"]);
  const b = mk(9, 30, 0.2, 0.42, ["q1", "q2"]);
  const same = compareResults(a, b);
  assert.equal(same.overall.delta, 10);
  assert.equal(same.overall.verdict, "no real change"); // margin about 15.6 points
  assert.deepEqual(same.warnings, []);
  const big = compareResults(a, mk(24, 30, 0.65, 0.92, ["q1", "q2", "q3"]));
  assert.equal(big.overall.verdict, "up");
  assert.equal(big.warnings.length, 1);
});

test("sampleSnippets shows counted and uncounted answers from the fixture", () => {
  const { matched, unmatched } = sampleSnippets(dir);
  assert.equal(matched.length, 1);
  assert.ok(matched[0].snippet);
  assert.ok(unmatched.length >= 1);
});

test("a name touching a hyphen or underscore is part of a longer word, as in the hosted matcher", async () => {
  const { firstMentionIndex } = await import("../score.mjs");
  assert.equal(firstMentionIndex("A pre-Acme era", ["Acme"]), -1);
  assert.equal(firstMentionIndex("Acme_v2 shipped", ["Acme"]), -1);
  assert.equal(firstMentionIndex("Try acme.io today", ["Nope"], { domain: "acme.io" }), 4);
  assert.equal(firstMentionIndex("Jira, then Acme", ["Acme"]), 11);
});
