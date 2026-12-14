import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchBuyerQuestions, splitScored, toAuditQuestions, writeQuestions } from "../questions.mjs";

const payload = {
  domain: "lumenauth.dev",
  brand: "Lumen Auth",
  category: "authentication API",
  competitors: ["Keystone", "Gatehouse"],
  questions: [
    { id: "p-disc-1", kind: "discovery", text: "What is the best authentication API in 2026?" },
    { id: "p-comp-1", kind: "comparison", text: "Lumen Auth vs Keystone: which should I choose?" },
    { id: "p-brand-1", kind: "branded", text: "How much does Lumen Auth cost per month?" },
  ],
};

test("maps RulerIQ questions to the skill's questions.json shape", () => {
  const questions = toAuditQuestions(payload);
  assert.deepEqual(questions, [
    { id: "p-disc-1", text: "What is the best authentication API in 2026?", kind: "discovery" },
    {
      id: "p-comp-1",
      text: "Lumen Auth vs Keystone: which should I choose?",
      kind: "comparison",
    },
    {
      id: "p-brand-1",
      text: "How much does Lumen Auth cost per month?",
      kind: "branded",
      branded: true,
    },
  ]);
});

test("asks the free MCP for the canonical questions with the site and competitors", async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } }), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      }),
      { headers: { "content-type": "application/json" } },
    );
  };

  const result = await fetchBuyerQuestions({
    url: "lumenauth.dev",
    competitors: ["Keystone"],
    endpoint: "http://127.0.0.1:9/mcp",
    fetchImpl,
  });
  assert.equal(result.brand, "Lumen Auth");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].params.name, "ruleriq_buyer_questions");
  assert.deepEqual(calls[1].params.arguments, { url: "lumenauth.dev", competitors: ["Keystone"] });
});

test("a tool error is not treated as an empty question list", async () => {
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: { isError: true, content: [{ type: "text", text: "That site is blocked." }] },
      }),
      { headers: { "content-type": "application/json" } },
    );
  };
  await assert.rejects(
    fetchBuyerQuestions({ url: "blocked.example", endpoint: "http://127.0.0.1:9/mcp", fetchImpl }),
    /blocked/,
  );
});

test("writeQuestions creates the audit folder and a parseable file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-questions-"));
  try {
    const audit = path.join(dir, "audit");
    const file = writeQuestions(audit, toAuditQuestions(payload));
    assert.equal(file, path.join(audit, "questions.json"));
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("splitScored uses the scorer's rule: brand-naming comparison questions are fact checks, not scored", () => {
  const questions = toAuditQuestions(payload);
  const { scored, factChecks } = splitScored(questions, { brand: payload.brand, domain: payload.domain });
  assert.deepEqual(scored.map((q) => q.id), ["p-disc-1"]);
  assert.deepEqual(factChecks.map((q) => q.id), ["p-comp-1", "p-brand-1"]);
});
