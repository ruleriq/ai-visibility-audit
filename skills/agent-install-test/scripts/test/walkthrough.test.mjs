import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPrompt, parseWalkthrough, walkthrough } from "../walkthrough.mjs";

const REPLY = JSON.stringify({
  steps: [
    { n: 1, docsSaid: "npm install acme", action: "run it", outcome: "ok", missing: "", fix: "" },
    { n: 2, docsSaid: "paste the key", action: "none", outcome: "stuck", missing: "where to find the key", fix: "Link the dashboard page" },
    { n: 3, docsSaid: "run init", action: "guess flags", outcome: "weird", missing: "", fix: "" },
  ],
  summary: "Stuck at 2.",
});

function docsDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-docs-"));
  fs.writeFileSync(path.join(dir, "quickstart.md"), "# Quickstart\n\n1. Run `npm install acme@latest`.\n2. Paste your API key.\n");
  return dir;
}

test("the prompt names the product and demands one JSON object", () => {
  const p = buildPrompt("Acme", ["quickstart.md"]);
  assert.match(p, /Set up Acme using only the docs/);
  assert.match(p, /ONLY one JSON object/);
});

test("parses a reply with prose around the JSON and normalises outcomes", () => {
  const r = parseWalkthrough(`Here you go:\n${REPLY}\nDone.`);
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps.map((s) => s.outcome), ["ok", "stuck", "guessed"]);
});

test("rejects replies without usable JSON", () => {
  assert.equal(parseWalkthrough("I could not do it.").ok, false);
  assert.equal(parseWalkthrough("{ nope }").ok, false);
  assert.equal(parseWalkthrough('{"steps":[]}').ok, false);
});

test("builds results with blockers before friction, static findings, and a clean isolated run", async () => {
  const dir = docsDir();
  const seen = {};
  const run = async (claudePath, prompt, cwd) => {
    seen.cwd = cwd;
    seen.files = fs.readdirSync(path.join(cwd, "docs"));
    seen.top = fs.readdirSync(cwd);
    return { code: 0, stdout: REPLY, stderr: "" };
  };
  try {
    const res = await walkthrough({ docsPath: dir, product: "Acme", run });
    assert.equal(res.schema, 1);
    assert.equal(res.agent.completed, false);
    assert.equal(res.agent.blockers.length, 1);
    assert.equal(res.agent.blockers[0].missing, "where to find the key");
    assert.equal(res.agent.friction.length, 1);
    assert.ok(res.static.findings.some((f) => f.rule));
    assert.deepEqual(seen.files, ["quickstart.md"]);
    assert.deepEqual(seen.top, ["docs"]);
    assert.ok(!fs.existsSync(seen.cwd), "temp folder is removed");
    assert.ok(res.limits.length >= 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("records a plan limit, a spawn failure and bad output without throwing", async () => {
  const dir = docsDir();
  try {
    const limit = await walkthrough({ docsPath: dir, product: "Acme", run: async () => ({ code: 1, stdout: "", stderr: "You've hit your usage limit" }) });
    assert.match(limit.agent.error, /plan limit/);
    const spawnFail = await walkthrough({ docsPath: dir, product: "Acme", run: async () => ({ spawnError: "ENOENT" }) });
    assert.equal(spawnFail.agent.ran, false);
    const junk = await walkthrough({ docsPath: dir, product: "Acme", run: async () => ({ code: 0, stdout: "I tried my best at this walkthrough.", stderr: "" }) });
    assert.match(junk.agent.error, /did not return a JSON object/);
    assert.equal(junk.agent.completed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a walkthrough with no stuck steps is completed", async () => {
  const dir = docsDir();
  try {
    const ok = JSON.stringify({ steps: [{ n: 1, docsSaid: "a", action: "b", outcome: "ok" }], summary: "fine" });
    const res = await walkthrough({ docsPath: dir, product: "Acme", run: async () => ({ code: 0, stdout: ok, stderr: "" }) });
    assert.equal(res.agent.completed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
