import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildBrief, checkWrongFacts, fanoutsFrom, findQuestion, main, renderMarkdown, summarizeAnswers } from "../brief.mjs";

const brand = { brand: "Lumen Auth", domain: "lumenauth.dev" };
const questions = [{ id: "q1", text: "Best authentication API for B2B SaaS?" }, { id: "q2", text: "Best SSO tool?" }];
const results = {
  answers: [
    { questionId: "q1", engine: "chatgpt", named: false, competitors: ["Keystone"], urls: ["https://lumenauth.dev/pricing", "https://blog.example.com/best-auth"] },
    { questionId: "q1", engine: "claude", named: false, competitors: ["Keystone", "Gatehouse"], urls: ["https://blog.example.com/best-auth/"] },
    { questionId: "q2", engine: "claude", named: true, competitors: [], urls: [] },
  ],
};

test("finds a question by id or unique text", () => {
  assert.equal(findQuestion(questions, "q2").id, "q2");
  assert.equal(findQuestion(questions, "sso").id, "q2");
  assert.throws(() => findQuestion(questions, "best"), /matches 2/);
  assert.throws(() => findQuestion(questions, "zzz"), /No question/);
});

test("summary counts only this question and flags own pages", () => {
  const s = summarizeAnswers(results, "q1", brand);
  assert.equal(s.answers, 2);
  assert.equal(s.named, 0);
  assert.deepEqual(s.competitors.map((c) => c.name), ["Keystone", "Gatehouse"]);
  assert.equal(s.citedPages[0].url, "https://blog.example.com/best-auth");
  assert.equal(s.citedPages[0].engines.length, 2);
  assert.equal(s.citedPages.find((p) => p.own).url, "https://lumenauth.dev/pricing");
});

test("fan-outs and wrong facts shape the outline; no prose is written", () => {
  const fanouts = fanoutsFrom({ summary: { fanouts: [{ query: "auth api pricing 2026", engines: ["chatgpt"], namedRate: 0 }] } });
  const wrong = checkWrongFacts([{ claim: "Costs $99", correct: "Costs $49 per month", source: "https://lumenauth.dev/pricing" }]);
  const b = buildBrief({ brand, question: questions[0], summary: summarizeAnswers(results, "q1", brand), fanouts, wrongFacts: wrong });
  const headings = b.sections.map((s) => s.heading);
  assert.equal(headings[0], questions[0].text);
  assert.ok(headings.includes("auth api pricing 2026"));
  assert.ok(headings.some((h) => h.includes("compared with Keystone, Gatehouse")));
  assert.ok(b.sections.find((s) => s.heading === "Facts to state correctly").body[0].includes("Costs $49 per month"));
  assert.equal(b.updateFirst.length, 1);
  const md = renderMarkdown(b);
  assert.match(md, /Nothing is published/);
  assert.match(md, /\[ANSWER\]/);
});

test("rejects malformed wrong facts", () => {
  assert.throws(() => checkWrongFacts({}), /JSON array/);
  assert.throws(() => checkWrongFacts([{ claim: "x" }]), /needs "claim" and "correct"/);
});

test("main writes the brief into audit/briefs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-"));
  for (const [n, v] of [["brand.json", brand], ["questions.json", questions], ["results.json", results]]) fs.writeFileSync(path.join(dir, n), JSON.stringify(v));
  let out = "";
  assert.equal(main([dir, "--question", "q1", "--write"], { stdout: { write: (c) => (out += c) }, stderr: { write() {} } }), 0);
  assert.ok(fs.existsSync(path.join(dir, "briefs", "q1.md")));
  assert.equal(main([dir], { stdout: { write() {} }, stderr: { write() {} } }), 1);
});
