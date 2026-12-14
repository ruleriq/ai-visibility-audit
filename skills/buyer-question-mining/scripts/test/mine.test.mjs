import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cuesOf, intentsOf, isQuestion, main, mine, toText } from "../mine.mjs";

const docs = [
  { name: "call1.txt", text: "Sam: What is the best AEO tool for a small agency?\nWe have a budget under $200 per month." },
  { name: "call2.txt", text: "Which is the best AEO tool for a small agency? Also, how much does Acme cost?" },
  { name: "ticket3.md", text: "Looking for an alternative to Acme that works with HubSpot.\nCan you email me at sam@example.com?" },
];

test("finds, merges and ranks questions by distinct documents", () => {
  const r = mine(docs, { brand: "Acme", ourTerms: ["AEO", "GEO"] });
  assert.equal(r.documents, 3);
  assert.equal(r.discovery[0].documents, 2);
  assert.match(r.discovery[0].question, /best AEO tool/i);
  assert.ok(r.branded.some((q) => /Acme/.test(q.question)));
  assert.ok(!r.discovery.some((q) => /Acme/.test(q.question)));
});

test("tags intent and persona, budget and country cues", () => {
  assert.deepEqual(intentsOf("best crm vs hubspot"), ["versus", "best-x"]);
  assert.deepEqual(cuesOf("cheap seo tool for an agency in the UK").sort(), ["budget", "country:uk", "persona:agency"]);
});

test("question detector keeps questions and drops statements", () => {
  assert.ok(isQuestion("How do I connect this to HubSpot?"));
  assert.ok(!isQuestion("We signed up last week."));
  assert.ok(isQuestion("Looking for a tool that tracks ChatGPT answers"));
});

test("redacts emails and reports vocabulary gaps", () => {
  const r = mine([{ name: "a", text: "Can you email sam@example.com about pricing for ranking in ChatGPT?" }, { name: "b", text: "How does pricing work for ranking in ChatGPT?" }], { ourTerms: ["GEO"] });
  assert.ok(!JSON.stringify(r).includes("sam@example.com"));
  assert.equal(r.ourTerms[0].verdict, "customers never used this word");
});

test("subtitle timestamps are dropped and the CLI runs end to end", () => {
  assert.equal(toText("a.vtt", "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nWhat is the best tool?").trim(), "What is the best tool?");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mine-"));
  fs.writeFileSync(path.join(dir, "a.txt"), "What is the best AEO tool for agencies?");
  const out = path.join(dir, "q.txt");
  const text = main([dir, "--questions-out", out]);
  assert.match(text, /Buyer questions mined/);
  assert.match(fs.readFileSync(out, "utf8"), /best AEO tool/);
  assert.throws(() => main([]), /at least one/);
});

test("matches the shared vectors", async () => {
  const v = JSON.parse(fs.readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
  const r = mine(v.docs, v.options);
  assert.equal(r.documents, v.expect.documents);
  assert.match(r.discovery[0].question, new RegExp(v.expect.topQuestionPattern, "i"));
  assert.equal(r.discovery[0].documents, v.expect.topQuestionDocuments);
  assert.ok(r.branded.some((q) => new RegExp(v.expect.brandedPattern).test(q.question)));
});
