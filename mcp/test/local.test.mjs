import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MINE_TOOL_NAME, SCORE_FOLDER_TOOL_NAME, SNAPSHOT_LINE, TOOL_NAME, runMineQuestions, runScoreFolder, buildAuditFiles, defaultDeps, handleMessage, renderSnapshot, resolveKeys, runSnapshot } from "../ruleriq-local.mjs";

function fakeDeps({ env = { OPENAI_API_KEY: "sk-test" }, answers = ["Acme is a solid pick. Beta and Gamma also exist.", "Beta is the leader."] } = {}) {
  const seen = { asked: 0, dirs: [], fetched: 0 };
  return {
    seen,
    deps: {
      env,
      fileEnv: {},
      async fetchQuestions() {
        seen.fetched += 1;
        return ["What is the best invoicing tool?", "Which invoicing tool suits agencies?"];
      },
      async plan(dir) {
        seen.dirs.push(dir);
        return { questions: 2, withKey: ["chatgpt"], missing: ["claude", "gemini", "perplexity"], jobs: [1, 2, 3, 4, 5, 6], estUsd: 0.12 };
      },
      async runAsk(dir) {
        seen.asked += 1;
        fs.mkdirSync(path.join(dir, "answers", "chatgpt"), { recursive: true });
        answers.forEach((text, i) => fs.writeFileSync(path.join(dir, "answers", "chatgpt", `q0${i + 1}-r1.md`), text));
      },
      score: defaultDeps().score,
    },
  };
}

test("keys resolve under the standard names and RULERIQ_* names win", () => {
  assert.deepEqual(resolveKeys({ OPENAI_API_KEY: "a", RULERIQ_OPENAI_KEY: "b", GEMINI_API_KEY: "g" }), { OPENAI_API_KEY: "b", GEMINI_API_KEY: "g" });
  assert.deepEqual(resolveKeys({}, { ANTHROPIC_API_KEY: "c" }), { ANTHROPIC_API_KEY: "c" });
});

test("with no keys it refuses and sends nothing", async () => {
  const { deps, seen } = fakeDeps({ env: {} });
  const out = await runSnapshot({ domain: "acme.com", questions: ["q?"] }, deps);
  assert.equal(out.isError, true);
  assert.match(out.text, /No AI keys found/);
  assert.equal(seen.asked, 0);
});

test("without confirmSpend it only plans, and your own questions stay local", async () => {
  const { deps, seen } = fakeDeps();
  const out = await runSnapshot({ domain: "https://www.acme.com/pricing", questions: ["What is the best invoicing tool?"] }, deps);
  assert.match(out.text, /about \$0\.12/);
  assert.match(out.text, /Nothing was sent/);
  assert.equal(seen.asked, 0);
  assert.equal(seen.fetched, 0);
});

test("with confirmSpend it scores the answers, prints the snapshot line once, and keeps nothing on disk", async () => {
  const { deps, seen } = fakeDeps();
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", competitors: ["Beta", "Gamma"], confirmSpend: true }, deps);
  assert.ok(!out.isError, out.text);
  assert.match(out.text, /Acme: named in 1\/2/);
  assert.match(out.text, /Beta 2/);
  assert.equal(out.text.split(SNAPSHOT_LINE).length - 1, 1);
  assert.equal(seen.fetched, 1);
  assert.equal(fs.existsSync(seen.dirs[0]), false);
});

test("RULERIQ_QUIET removes the snapshot line", async () => {
  const { deps } = fakeDeps({ env: { OPENAI_API_KEY: "sk-test", RULERIQ_QUIET: "1" } });
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", questions: ["a?", "b?"], confirmSpend: true }, deps);
  assert.ok(!out.text.includes(SNAPSHOT_LINE));
  assert.ok(renderSnapshot({ brand: "A", overall: { named: 0, answers: 0, rate: 0, low: 0, high: 0 }, byEngine: {}, mentionsByBrand: {}, citedDomains: {}, whyYouLost: { cited_not_named: 0, competitors_named: 0, open_ground: 0 } }, { quiet: true }).indexOf("snapshot") === -1);
});

test("a failing question builder tells the user to pass their own questions", async () => {
  const { deps } = fakeDeps();
  deps.fetchQuestions = async () => {
    throw new Error("offline");
  };
  const out = await runSnapshot({ domain: "acme.com" }, deps);
  assert.equal(out.isError, true);
  assert.match(out.text, /Pass your own `questions`/);
});

test("files are built from the domain, with stable question ids", () => {
  const f = buildAuditFiles({ domain: "https://www.Acme.com/x", competitors: ["Beta"], questions: ["a?", "b?"] });
  assert.equal(f.brand.domain, "acme.com");
  assert.equal(f.brand.brand, "acme");
  assert.deepEqual(f.questions.map((q) => q.id), ["q01", "q02"]);
  assert.throws(() => buildAuditFiles({ domain: "nope", questions: [] }), /acme\.com/);
});

test("the MCP handshake lists the three tools and rejects unknown calls", async () => {
  const init = await handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.serverInfo.name, "ruleriq-local");
  const list = await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), [TOOL_NAME, SCORE_FOLDER_TOOL_NAME, MINE_TOOL_NAME]);
  const bad = await handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope" } });
  assert.equal(bad.error.code, -32602);
  assert.equal(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

const FIXTURE = new URL("../../skills/ai-visibility-audit/scripts/test/fixture", import.meta.url).pathname;
const MINE_VECTORS = JSON.parse(fs.readFileSync(new URL("../../skills/buyer-question-mining/scripts/test/vectors.json", import.meta.url), "utf8"));

test("score_folder scores an audit folder like score.mjs and stays local", async () => {
  const out = await runScoreFolder({ dir: FIXTURE });
  assert.ok(!out.isError, out.text);
  assert.match(out.text, /Lumen Auth: named in 1\/7/);
  assert.ok(!out.text.includes(SNAPSHOT_LINE));
  const direct = (await defaultDeps().score(FIXTURE)).overall;
  assert.equal(out.structured.overall.named, direct.named);
  assert.equal(out.structured.overall.answers, direct.answers);
});

test("score_folder explains a folder that is not an audit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-empty-"));
  try {
    const out = await runScoreFolder({ dir });
    assert.equal(out.isError, true);
    assert.match(out.text, /brand\.json not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("mine_questions returns the shared-vector result and redacts emails", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-mine-"));
  try {
    for (const d of MINE_VECTORS.docs) fs.writeFileSync(path.join(dir, d.name), d.text);
    const out = await runMineQuestions({ paths: [dir], ...MINE_VECTORS.options });
    assert.ok(!out.isError, out.text);
    assert.equal(out.structured.documents, MINE_VECTORS.expect.documents);
    assert.match(out.structured.discovery[0].question, new RegExp(MINE_VECTORS.expect.topQuestionPattern, "i"));
    assert.equal(out.structured.discovery[0].documents, MINE_VECTORS.expect.topQuestionDocuments);
    assert.ok(!out.text.includes("sam@example.com"));
    assert.match(out.text, /Discovery questions/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("mine_questions needs paths and reports missing files as an error", async () => {
  assert.equal((await runMineQuestions({ paths: [] })).isError, true);
  const out = await runMineQuestions({ paths: ["/nonexistent/ruleriq-nothing"] });
  assert.equal(out.isError, true);
});
