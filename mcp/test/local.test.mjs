import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MINE_TOOL_NAME, SCORE_FOLDER_TOOL_NAME, SNAPSHOT_LINE, TOOL_NAME, runMineQuestions, runScoreFolder, buildAuditFiles, defaultDeps, handleMessage, renderSnapshot, resolveKeys, runSnapshot } from "../ruleriq-local.mjs";

function fakeDeps({
  env = { OPENAI_API_KEY: "sk-test" },
  answers = ["Acme is a solid pick. Beta and Gamma also exist.\n\nSources:\n- https://acme.com/\n- https://g2.com/x\n", "Beta is the leader.\n\nSources:\n- https://g2.com/x\n"],
  priceAnswer = "Acme costs $49/month for Pro.",
  site = { pricesUsd: [49, 99], hasFreePlan: false },
  readability = 80,
} = {}) {
  const seen = { asked: 0, dirs: [], fetched: 0, siteFetched: 0, readabilityRun: 0 };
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
        const qs = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
        qs.forEach((q, i) => fs.writeFileSync(path.join(dir, "answers", "chatgpt", `${q.id}-r1.md`), q.branded ? priceAnswer : answers[i] ?? answers[0]));
      },
      score: defaultDeps().score,
      fullScoreModule: defaultDeps().fullScoreModule,
      scoreFull: defaultDeps().scoreFull,
      async sitePrices() {
        seen.siteFetched += 1;
        if (site instanceof Error) throw site;
        return site;
      },
      async siteReadability() {
        seen.readabilityRun += 1;
        return readability;
      },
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
  // The site pages and the readability check wait for the user's yes; the plan says so.
  assert.match(out.text, /Once agreed, it also reads acme\.com and acme\.com\/pricing for its prices and runs the readability check/);
  assert.match(out.text, /including 1 price question/);
  assert.equal(seen.siteFetched, 0);
  assert.equal(seen.readabilityRun, 0);
});

test("the plan with prices and readability given has no site steps; skipping says what becomes unavailable", async () => {
  const { deps } = fakeDeps();
  const given = await runSnapshot({ domain: "acme.com", questions: ["a?"], prices: [49], siteReadability: 70 }, deps);
  assert.ok(!/Once agreed/.test(given.text));
  const skipped = await runSnapshot({ domain: "acme.com", questions: ["a?"], skipSiteFetch: true, skipReadability: true }, deps);
  assert.ok(!/Once agreed/.test(skipped.text));
  assert.ok(!/price question/.test(skipped.text));
  assert.match(skipped.text, /Prices right and Readability will be not available/);
});

test("a confirmed check leads with the Score for a single check, its parts and margin, then the named rate", async () => {
  const { deps, seen } = fakeDeps();
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", competitors: ["Beta", "Gamma"], questions: ["a?", "b?"], confirmSpend: true }, deps);
  assert.ok(!out.isError, out.text);
  assert.match(out.text, /^RulerIQ Score \(single check\): \d+(\.\d)? ± \d+(\.\d)? \(90% margin of error\)\./);
  assert.match(out.text, /not comparable with a tracked Score/);
  for (const part of ["Mention (40%)", "Citation (30%)", "Prices right (20%)", "Readability (10%)"]) assert.ok(out.text.includes(part), part);
  assert.match(out.text, /1 of 1 answers that stated a price were right/);
  assert.ok(out.text.indexOf("RulerIQ Score") < out.text.indexOf("named in"));
  assert.equal(out.structured.score.full, true);
  assert.equal(seen.siteFetched, 1);
  assert.equal(seen.readabilityRun, 1);
  // The price question never counts toward the named rate.
  assert.match(out.text, /Acme: named in 1\/2/);
});

test("prices and readability given by the user mean no site fetch and no npx", async () => {
  const { deps, seen } = fakeDeps();
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", questions: ["a?", "b?"], prices: [49, 99], siteReadability: 64, confirmSpend: true }, deps);
  assert.equal(out.structured.score.full, true);
  assert.equal(out.structured.score.components.readiness.value, 64);
  assert.equal(seen.siteFetched, 0);
  assert.equal(seen.readabilityRun, 0);
});

test("a site that cannot be read leaves Prices right not available and the partial number is not called the Score", async () => {
  const { deps } = fakeDeps({ site: null });
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", questions: ["a?", "b?"], confirmSpend: true }, deps);
  assert.match(out.text, /^RulerIQ Score \(single check\): not available\. Prices right was not measured/);
  assert.match(out.text, /could not be read, so there were no prices to check against/);
  assert.match(out.text, /NOT the RulerIQ Score/);
  assert.equal(out.structured.score.full, false);
  assert.deepEqual(out.structured.score.notMeasured, ["facts"]);
  assert.ok(!/90% margin of error\)/.test(out.text));
});

test("a failed or skipped readability check is named, and a skipped site fetch never calls the fetcher", async () => {
  const { deps, seen } = fakeDeps({ readability: null });
  const failed = await runSnapshot({ domain: "acme.com", brand: "Acme", questions: ["a?", "b?"], confirmSpend: true }, deps);
  assert.match(failed.text, /Readability was not measured/);
  assert.match(failed.text, /could not run/);
  const skipped = await runSnapshot({ domain: "acme.com", brand: "Acme", questions: ["a?", "b?"], skipSiteFetch: true, skipReadability: true, confirmSpend: true }, deps);
  assert.match(skipped.text, /Prices right and Readability were not measured/);
  assert.match(skipped.text, /skipSiteFetch/);
  assert.equal(seen.siteFetched, 1); // only the first call
});

test("with confirmSpend it scores the answers, prints the snapshot line once, and keeps nothing on disk", async () => {
  const { deps, seen } = fakeDeps();
  const out = await runSnapshot({ domain: "acme.com", brand: "Acme", competitors: ["Beta", "Gamma"], confirmSpend: true }, deps);
  assert.ok(!out.isError, out.text);
  assert.match(out.text, /Acme: named in 1\/2/);
  assert.match(out.text, /Beta 2/);
  assert.match(out.text, /RulerIQ Score \(single check\)/);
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

test("score_folder reports the Score for a single check, with what the folder lacks named, and stays local", async () => {
  const out = await runScoreFolder({ dir: FIXTURE });
  assert.match(out.text, /^RulerIQ Score \(single check\): not available\. Prices right and Readability were not measured/);
  assert.match(out.text, /NOT the RulerIQ Score/);
  assert.match(out.text, /site\.json/);
  assert.equal(out.structured.score.full, false);
  assert.ok(out.text.indexOf("RulerIQ Score") < out.text.indexOf("Lumen Auth: named in"));
});

test("score_folder gives the full Score when the folder holds prices, a branded price answer and site.json", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-full-"));
  try {
    fs.cpSync(FIXTURE, dir, { recursive: true });
    const brand = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
    fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify({ ...brand, prices: [29, 99] }));
    fs.writeFileSync(path.join(dir, "site.json"), JSON.stringify({ score: 72 }));
    const out = await runScoreFolder({ dir });
    // q03 is the fixture's branded question; its answer states no price, so Prices right sits at 50.
    assert.match(out.text, /^RulerIQ Score \(single check\): \d/);
    assert.equal(out.structured.score.full, true);
    assert.equal(out.structured.score.components.readiness.value, 72);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
