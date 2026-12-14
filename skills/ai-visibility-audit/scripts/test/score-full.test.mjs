import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  brandRefs,
  buildScoreInput,
  computeScore,
  freePlanVerdict,
  parseAnswer,
  positionWeight,
  priceVerdict,
  rankOf,
  renderScore,
  rng,
  scoreFullAudit,
  siteFactsFromPrices,
  siteFactsFromText,
} from "../score-full.mjs";

test("the seeded generator is mulberry32 and repeats", () => {
  const a = rng(42);
  const b = rng(42);
  const xs = [a(), a(), a()];
  assert.deepEqual(xs, [b(), b(), b()]);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.equal(rng(42)().toFixed(10), "0.6011037519");
});

test("rank is first appearance among tracked brands; weights follow the method", () => {
  const { target, comps } = brandRefs({ brand: "Acmetric", domain: "acmetric.io", competitors: { Brightwave: {}, Corvexa: {} } });
  assert.equal(rankOf("Brightwave, Corvexa and acmetric.io.", target, comps), 3);
  assert.equal(rankOf("Acmetric first.", target, comps), 1);
  assert.equal(rankOf("Neither.", target, comps), null);
  assert.deepEqual([1, 2, 3, 4, 9, null].map(positionWeight), [1, 0.7, 0.5, 0.2, 0.2, 0]);
});

test("a namesake's sentence does not count as the brand", () => {
  const { target } = brandRefs({ brand: "Lumen Auth", aliases: ["Lumen"], not_confused_with: [{ name: "Lumen Technologies", terms: ["telecom"] }] });
  assert.equal(rankOf("Lumen is a telecom firm.", target, []), null);
  assert.equal(rankOf("Lumen is a telecom firm. Try Lumen for SSO.", target, []), 1);
});

test("an ordinary-word brand counts only when used as a name (the hosted entity check)", () => {
  const { target, comps } = brandRefs({ brand: "Linear", domain: "linear.app", category: "issue tracking", competitors: { Jira: {} } });
  assert.equal(rankOf("A linear process is slow. Jira is common.", target, comps), null);
  assert.equal(rankOf("Linear regression is unrelated.", target, comps), null);
  assert.equal(rankOf("Jira first, then **Linear**.", target, comps), 2);
  assert.equal(rankOf("Linear is a fast issue tracker.", target, comps), 1);
  // A hyphen or underscore makes it part of a longer word, as in the hosted matcher.
  assert.equal(rankOf("A pre-Linear era; Jira.", target, comps), null);
});

test("a question that uses the brand's name or domain is not scored; a branded one is not either", () => {
  const b = { brand: "Linear", domain: "linear.app", competitors: { Jira: {} } };
  const qs = [
    { id: "q1", text: "What is the best issue tracker?" },
    { id: "q2", text: "Linear vs Jira?" },
    { id: "q3", text: "Which tracker is faster, like linear.app?" },
    { id: "q4", text: "How much is it?", branded: true },
  ];
  const as = qs.map((q) => ({ questionId: q.id, engine: "claude", run: 1, text: "Linear.", citations: [] }));
  const input = buildScoreInput({ brand: b, questions: qs, answers: as });
  assert.deepEqual(input.mention.map((c) => c.promptId), ["q1"]);
});

test("price verdicts: only stated prices count, floors only refute lower figures", () => {
  const site = siteFactsFromText("Pro $49/month. Business $199/mo. Free plan included.");
  assert.deepEqual(site.pricesUsd, [49, 199]);
  assert.equal(site.hasFreePlan, true);
  assert.equal(priceVerdict("Pro is $49/month.", site), "correct");
  assert.equal(priceVerdict("Pro is $59/month.", site), "wrong");
  assert.equal(priceVerdict("Contact sales.", site), "unknown");
  assert.equal(freePlanVerdict("There is no free plan.", site), "wrong");
  assert.equal(freePlanVerdict("It has a free plan.", site), "correct");
  const floors = siteFactsFromPrices([79], { floorsOnly: true });
  assert.equal(priceVerdict("It costs $99/month.", floors), "unknown");
  assert.equal(priceVerdict("It costs $29/month.", floors), "wrong");
  assert.equal(freePlanVerdict("free plan", siteFactsFromPrices([79])), null);
});

test("answers split into text and the Sources list", () => {
  const a = parseAnswer("Acmetric is good.\n\nSources:\n- https://a.com/x\n- https://b.com/y\n");
  assert.equal(a.text, "Acmetric is good.");
  assert.deepEqual(a.citations, ["https://a.com/x", "https://b.com/y"]);
  assert.deepEqual(parseAnswer("See https://c.com/z.").citations, ["https://c.com/z"]);
});

const brand = { brand: "Acmetric", domain: "acmetric.io", competitors: { Brightwave: { aliases: [] } } };
const questions = [
  { id: "q01", text: "Best analytics tool?" },
  { id: "q02", text: "Acmetric vs Brightwave?" },
  { id: "qp", text: "How much does Acmetric cost?", branded: true },
];
const answers = [
  { questionId: "q01", engine: "claude", run: 1, text: "Brightwave, then Acmetric.", citations: ["https://g2.com/a", "https://x.com/b"] },
  { questionId: "q01", engine: "chatgpt", run: 1, text: "Acmetric.", citations: ["https://g2.com/a"] },
  { questionId: "q01", engine: "chatgpt", run: 2, text: "Brightwave.", citations: ["https://x.com/b"] },
  { questionId: "q02", engine: "chatgpt", run: 1, text: "Acmetric.", citations: ["https://ignored.com"] },
  { questionId: "qp", engine: "chatgpt", run: 1, text: "Acmetric is $49/mo.", citations: [] },
  { questionId: "qp", engine: "chatgpt", run: 2, text: "Acmetric is $59/mo.", citations: [] },
];

test("Score input: branded and brand-naming questions never feed Named or Cited; engines in fixed order", () => {
  const input = buildScoreInput({ brand, questions, answers, site: siteFactsFromPrices([49]), readiness: 80 });
  assert.deepEqual(input.mention, [
    { promptId: "q01", engine: "chatgpt", runs: [1, 0] },
    { promptId: "q01", engine: "claude", runs: [0.7] },
  ]);
  assert.deepEqual(input.cited, [
    { url: "https://g2.com/a", citations: 2, mentionsBrand: true },
    { url: "https://x.com/b", citations: 2, mentionsBrand: true },
  ]);
  assert.deepEqual(input.factCells, [{ promptId: "qp", engine: "chatgpt", verdicts: ["correct", "wrong"] }]);
});

test("full Score: weights, point values and a stable band", () => {
  const input = buildScoreInput({ brand, questions, answers, site: siteFactsFromPrices([49]), readiness: 80 });
  const r = computeScore(input);
  assert.equal(r.full, true);
  // Named = mean(0.5, 0.7) = 60; Cited 100; Prices 50; Readability 80.
  assert.equal(r.components.mention.value, 60);
  assert.equal(r.components.citation.value, 100);
  assert.equal(r.components.facts.value, 50);
  assert.equal(r.score, Math.round((0.4 * 60 + 0.3 * 100 + 0.2 * 50 + 0.1 * 80) * 10) / 10);
  assert.deepEqual(computeScore(input), r);
  assert.match(renderScore(r), /^RulerIQ Score \(single check\): 72 ± [\d.]+ \(90% margin of error\)\./);
  assert.match(renderScore(r), /not comparable with a tracked Score/);
  assert.match(renderScore(r), /1 of 2 answers that stated a price were right/);
});

test("a missing part is not measured and the result never calls the rest the Score", () => {
  const input = buildScoreInput({ brand, questions, answers, site: null, readiness: null });
  assert.equal(input.factCells, null);
  const r = computeScore(input);
  assert.equal(r.full, false);
  assert.equal(r.partsMeasured, 2);
  assert.deepEqual(r.notMeasured, ["facts", "readiness"]);
  assert.equal(r.components.facts.value, null);
  assert.equal(r.score, Math.round(((0.4 * 60 + 0.3 * 100) / 0.7) * 10) / 10);
  const text = renderScore(r);
  assert.match(text, /RulerIQ Score \(single check\): not available/);
  assert.match(text, /Prices right and Readability were not measured, so only 2 of 4 parts could be scored/);
  assert.match(text, /NOT the RulerIQ Score and is not comparable with one/);
  assert.match(text, /Prices right \(20%\): not available/);
  assert.match(text, /Readability \(10%\): not available/);
  assert.doesNotMatch(text, /90% margin of error/);
  // Prices known but nothing to check them with: still not measured.
  assert.equal(buildScoreInput({ brand, questions: questions.slice(0, 2), answers, site: siteFactsFromPrices([49]), readiness: 50 }).factCells, null);
  assert.equal(buildScoreInput({ brand, questions, answers, site: siteFactsFromText("no prices here"), readiness: 50 }).factCells, null);
});

test("no scored question or no cited page makes that part not available, never a silent 0", () => {
  const onlyBranded = buildScoreInput({ brand, questions: [questions[2]], answers: answers.filter((a) => a.questionId === "qp"), site: siteFactsFromPrices([49]), readiness: 80 });
  const r = computeScore(onlyBranded);
  assert.deepEqual(r.notMeasured, ["mention", "citation"]);
  assert.equal(r.components.mention.value, null);
  assert.equal(r.full, false);
  const noCites = buildScoreInput({ brand, questions, answers: answers.map((a) => ({ ...a, citations: [] })), site: siteFactsFromPrices([49]), readiness: 80 });
  assert.deepEqual(computeScore(noCites).notMeasured, ["citation"]);
});

test("scores an audit folder with brand.json prices and site.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "score-full-"));
  try {
    fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify({ ...brand, prices: [49] }));
    fs.writeFileSync(path.join(dir, "questions.json"), JSON.stringify(questions));
    fs.writeFileSync(path.join(dir, "site.json"), JSON.stringify({ score: 80 }));
    for (const a of answers) {
      fs.mkdirSync(path.join(dir, "answers", a.engine), { recursive: true });
      const sources = a.citations.length ? `\n\nSources:\n${a.citations.map((u) => `- ${u}`).join("\n")}\n` : "\n";
      fs.writeFileSync(path.join(dir, "answers", a.engine, `${a.questionId}-r${a.run}.md`), a.text + sources);
    }
    const r = scoreFullAudit(dir);
    assert.equal(r.full, true);
    assert.equal(r.answers, 6);
    assert.equal(r.score, computeScore(buildScoreInput({ brand, questions, answers, site: siteFactsFromPrices([49]), readiness: 80 })).score);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
