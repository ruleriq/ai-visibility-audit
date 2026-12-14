#!/usr/bin/env node
// Self-hosted RulerIQ MCP server: the open-source rung. Zero dependencies, Node 20.6+.
//
// It runs ONE visibility check on your machine with your own AI keys and tells you where you stand today: the
// RulerIQ Score for that single check (Mention 40%, Citation 30%, Prices right 20%, Readability 10%, with its 90%
// margin of error, computed by skills/ai-visibility-audit/scripts/score-full.mjs by the published method), then the
// share of answers that name you with a 90% range, who is named instead, which of your pages the answers cite, and
// why each lost question was lost. It keeps nothing: the answers are written to a temporary folder, scored, and the
// folder is deleted. That is a snapshot by design, and its Score is not comparable with a tracked one.
//
//   node mcp/ruleriq-local.mjs [--env-file .env]
//
// Keys come from the environment or a .env file (same lookup as the bridge): OPENAI_API_KEY, ANTHROPIC_API_KEY,
// GEMINI_API_KEY, PERPLEXITY_API_KEY. An engine without a key is skipped. The keys go only to their providers.
// Other network use happens only after the user agrees to the cost, and each can be switched off: the brand's own
// homepage and /pricing page are read (SSRF-safe fetch from js-pricing-check) for its prices unless you pass
// `prices` or `skipSiteFetch`, and the readability check runs `npx -y ruleriq-readability` unless you pass
// `siteReadability` or `skipReadability`. A part that is skipped or fails is reported as not available. If you do
// not pass your own `questions`, the domain is sent to ruleriq.com's free question builder. Pass `questions` and
// switch the site steps off to stay fully local apart from the AI providers.
//
// Two more tools work on files already on disk and never touch the network or spend anything:
// ruleriq_score_folder (score an audit folder) and ruleriq_mine_questions (mine buyer questions from transcripts).
//
// To track this weekly with history and a trend line, use the hosted server (https://ruleriq.com/mcp).
// RULERIQ_QUIET=1 removes the one snapshot line from the output.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { findEnvFile, readEnvFile } from "./env.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(HERE, "..", "skills", "ai-visibility-audit", "scripts");
const PRICING_CHECK = path.join(HERE, "..", "skills", "js-pricing-check", "scripts", "check.mjs");
const MINE_SCRIPT = path.join(HERE, "..", "skills", "buyer-question-mining", "scripts", "mine.mjs");

export const LOCAL_VERSION = "0.3.0";
export const TOOL_NAME = "ruleriq_snapshot";
export const SNAPSHOT_LINE = "This is a single snapshot. Track it weekly for free at ruleriq.com, or store results yourself.";

const KEY_NAMES = {
  OPENAI_API_KEY: ["RULERIQ_OPENAI_KEY", "OPENAI_API_KEY"],
  ANTHROPIC_API_KEY: ["RULERIQ_ANTHROPIC_KEY", "ANTHROPIC_API_KEY"],
  GEMINI_API_KEY: ["RULERIQ_GEMINI_KEY", "GEMINI_API_KEY"],
  PERPLEXITY_API_KEY: ["RULERIQ_PERPLEXITY_KEY", "PERPLEXITY_API_KEY"],
};

export const TOOL = {
  name: TOOL_NAME,
  description:
    "Runs one AI visibility check on this machine with the user's own AI keys and returns the RulerIQ Score for that single check (0 to 100: Mention 40%, Citation 30%, Prices right 20%, Readability 10%, with its 90% margin of error; a single check, not comparable with a tracked Score), then how often ChatGPT, Perplexity, Gemini and Claude name the brand (3 runs each, 90% range), who is named instead, which pages are cited and why each lost question was lost. One branded price question is added to check the prices the answers state. If a part cannot be measured (no prices found on the site, or the readability check fails or is skipped) the result says so by name and gives no full Score, only the measured parts, labelled as not the Score. Keeps nothing: it is a snapshot. Call it first with confirmSpend omitted to get the question count and a cost estimate, tell the user, and only call it again with confirmSpend true once they agree; only then are the brand's homepage and /pricing page read and the readability check run (skip them with prices / skipSiteFetch and siteReadability / skipReadability). Without `questions`, only the domain is sent to ruleriq.com's free question builder; pass `questions` and skip the site steps to stay fully local apart from the AI providers.",
  inputSchema: {
    type: "object",
    properties: {
      domain: { type: "string", description: "The brand's site, for example acme.com." },
      brand: { type: "string", description: "The brand name as buyers say it. Defaults to the domain's first label." },
      aliases: { type: "array", items: { type: "string" }, description: "Other names the brand goes by." },
      competitors: { type: "array", items: { type: "string" }, description: "Competitor names to look for in the answers." },
      questions: { type: "array", items: { type: "string" }, description: "Your own buyer questions, without the brand's name. Leave out to use RulerIQ's free question builder." },
      prices: { type: "array", items: { type: "number" }, description: "The brand's monthly plan prices in USD, as on its pricing page. Leave out to read them from the homepage and /pricing after the cost is confirmed." },
      freePlan: { type: "boolean", description: "With `prices`: true if the brand has a free plan." },
      skipSiteFetch: { type: "boolean", description: "True to not read the brand's homepage or /pricing page. Without `prices`, Prices right is then not available." },
      siteReadability: { type: "number", minimum: 0, maximum: 100, description: "The readability score from `npx -y ruleriq-readability <url> --json`, if already run. Leave out to run it after the cost is confirmed." },
      skipReadability: { type: "boolean", description: "True to not run the readability check. Readability is then not available." },
      runs: { type: "integer", minimum: 1, maximum: 5, description: "Times each question is asked per engine. Default 3." },
      maxUsd: { type: "number", minimum: 0.1, maximum: 50, description: "Stops spending at this many dollars. Default 3." },
      confirmSpend: { type: "boolean", description: "True only after the user has agreed to the estimated cost." },
    },
    required: ["domain"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: true },
};

export const SCORE_FOLDER_TOOL_NAME = "ruleriq_score_folder";
export const MINE_TOOL_NAME = "ruleriq_mine_questions";

export const SCORE_FOLDER_TOOL = {
  name: SCORE_FOLDER_TOOL_NAME,
  description:
    "Scores an AI visibility audit folder that is already on this machine (brand.json, questions.json and answers/<engine>/<question>-r<run>.md, as the ai-visibility-audit skill writes them). Same scorers as the skill's score.mjs and score-full.mjs: the RulerIQ Score for that single check when the folder has what it needs (prices in brand.json or site-text.txt, a branded price question with answers, site.json from ruleriq-readability; a missing part is reported as not available, never guessed), then how often the brand is named with a 90% range per engine, who is named instead, cited domains and why each lost question was lost. Makes no network or AI calls and spends nothing.",
  inputSchema: {
    type: "object",
    properties: {
      dir: { type: "string", description: "Path to the audit folder." },
      answersDir: { type: "string", description: "Score a different answers folder (for example a paste-pack run). Defaults to <dir>/answers." },
    },
    required: ["dir"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
};

export const MINE_TOOL = {
  name: MINE_TOOL_NAME,
  description:
    "Mines buyer questions from local sales-call transcripts, support tickets or community threads (.txt .md .vtt .srt .csv .json): finds the questions, merges near-duplicates, ranks them by how many documents ask them, tags intent, and separates branded questions from discovery questions. Same code as the buyer-question-mining skill. Emails and phone numbers are redacted from the questions. Reads the given files only; no network or AI calls.",
  inputSchema: {
    type: "object",
    properties: {
      paths: { type: "array", items: { type: "string" }, minItems: 1, description: "Files or folders of transcripts, tickets or threads." },
      brand: { type: "string", description: "The brand name, so branded questions are kept out of the discovery list." },
      ourTerms: { type: "array", items: { type: "string" }, description: "Your own jargon (for example AEO) to compare with the words customers use." },
      top: { type: "integer", minimum: 1, maximum: 200, description: "How many questions to return. Default 25." },
    },
    required: ["paths"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
};

/** Keys the child process gets: standard names, RULERIQ_* names winning, then a .env file under both. */
export function resolveKeys(env = process.env, fileEnv = {}) {
  const out = {};
  for (const [standard, names] of Object.entries(KEY_NAMES)) {
    const value = names.map((n) => env[n] ?? fileEnv[n]).find((v) => typeof v === "string" && v.trim());
    if (value) out[standard] = value.trim();
  }
  return out;
}

const cleanDomain = (raw) => String(raw ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/^www\./i, "").toLowerCase();

export function buildAuditFiles({ domain, brand, aliases = [], competitors = [], questions }, { priceQuestion } = {}) {
  const host = cleanDomain(domain);
  if (!host || !host.includes(".")) throw new Error("domain must look like acme.com.");
  const name = (brand ?? host.split(".")[0]).trim();
  return {
    brand: {
      brand: name,
      domain: host,
      aliases,
      competitors: Object.fromEntries(competitors.map((c) => [c, { aliases: [] }])),
    },
    questions: [
      ...questions.map((text, i) => ({ id: `q${String(i + 1).padStart(2, "0")}`, text: String(text), words: "category" })),
      // Branded: checks the prices the answers state (Prices right); never counts toward Mention, Citation or the rates.
      ...(priceQuestion ? [{ id: "qp1", text: priceQuestion(name, host), words: "category", branded: true }] : []),
    ],
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const range = (r) => (r.answers ? `${r.named}/${r.answers} (${pct(r.rate)}, likely ${pct(r.low)} to ${pct(r.high)})` : "no answers");

export function renderSnapshot(result, { quiet = false, scoreText } = {}) {
  const lines = [];
  if (scoreText) lines.push(scoreText, "");
  lines.push(`${result.brand}: named in ${range(result.overall)} of the scored answers (90% range). This named rate counts each answer once, whatever the position; the Score above also weights position.`);
  for (const [engine, r] of Object.entries(result.byEngine)) lines.push(`- ${engine}: ${range(r)}`);
  const rivals = Object.entries(result.mentionsByBrand).filter(([n]) => n !== result.brand).slice(0, 5);
  if (rivals.length) lines.push(`Named in answers: ${rivals.map(([n, c]) => `${n} ${c}`).join(", ")}.`);
  const domains = Object.entries(result.citedDomains).slice(0, 5);
  if (domains.length) lines.push(`Most cited sources: ${domains.map(([d, c]) => `${d} (${c})`).join(", ")}.`);
  const why = result.whyYouLost;
  lines.push(`Where you were left out (question x engine): ${why.cited_not_named} cited but not named, ${why.competitors_named} competitors named instead, ${why.open_ground} open ground.`);
  lines.push("API answers are close to, but not the same as, what the consumer apps show a logged-in buyer.");
  if (!quiet) lines.push(SNAPSHOT_LINE);
  return lines.join("\n");
}

/** Dependencies are injectable so the tests never touch the network or spend money. */
export function defaultDeps() {
  return {
    env: process.env,
    fileEnv: {},
    async fetchQuestions(domain) {
      const { fetchBuyerQuestions, toAuditQuestions } = await import(path.join(SCRIPTS, "questions.mjs"));
      const payload = await fetchBuyerQuestions({ url: domain });
      return toAuditQuestions(payload).filter((q) => q.branded !== true).map((q) => q.text);
    },
    async plan(dir, opts) {
      const { plan } = await import(path.join(SCRIPTS, "ask.mjs"));
      return plan(dir, opts);
    },
    runAsk(dir, { runs, maxUsd, env }) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(SCRIPTS, "ask.mjs"), dir, "--runs", String(runs), "--max-usd", String(maxUsd), "--yes-spend"], { env, stdio: ["ignore", "ignore", "ignore"] });
        child.on("error", reject);
        child.on("exit", () => resolve());
      });
    },
    async score(dir, answersDir) {
      const { scoreAudit } = await import(path.join(SCRIPTS, "score.mjs"));
      return answersDir ? scoreAudit(dir, answersDir) : scoreAudit(dir);
    },
    async fullScoreModule() {
      return import(path.join(SCRIPTS, "score-full.mjs"));
    },
    async scoreFull(dir, answersDir, overrides) {
      const { scoreFullAudit } = await import(path.join(SCRIPTS, "score-full.mjs"));
      return scoreFullAudit(dir, answersDir ?? path.join(dir, "answers"), overrides);
    },
    /** The brand's own homepage and /pricing page, through the plugin's SSRF-safe fetcher; site facts, or null if neither could be read. */
    async sitePrices(host) {
      const { fetchRawHtml, visibleText } = await import(PRICING_CHECK);
      const { jsonLdBlocks, siteFactsFromText } = await import(path.join(SCRIPTS, "score-full.mjs"));
      const texts = [];
      const ld = [];
      for (const url of [`https://${host}/`, `https://${host}/pricing`]) {
        try {
          const page = await fetchRawHtml(url);
          if (page.status < 200 || page.status >= 300) continue;
          texts.push(visibleText(page.html));
          ld.push(...jsonLdBlocks(page.html));
        } catch {}
      }
      return texts.length ? siteFactsFromText(texts.join(" "), ld) : null;
    },
    /** Runs `npx -y ruleriq-readability https://<host> --json` and returns its 0..100 score, or null. */
    siteReadability(host) {
      return new Promise((resolve) => {
        let out = "";
        let child;
        try {
          child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["-y", "ruleriq-readability", `https://${host}`, "--json"], { cwd: os.tmpdir(), stdio: ["ignore", "pipe", "ignore"] });
        } catch {
          resolve(null);
          return;
        }
        const timer = setTimeout(() => child.kill(), 120_000);
        child.stdout.on("data", (d) => (out += d));
        child.on("error", () => {
          clearTimeout(timer);
          resolve(null);
        });
        child.on("close", () => {
          clearTimeout(timer);
          try {
            const score = JSON.parse(out).score;
            resolve(typeof score === "number" ? score : null);
          } catch {
            resolve(null);
          }
        });
      });
    },
    async mineQuestions(argv) {
      const { main: mineMain } = await import(MINE_SCRIPT);
      return mineMain(argv);
    },
    async renderMined(result) {
      const { renderMarkdown } = await import(MINE_SCRIPT);
      return renderMarkdown(result);
    },
  };
}

export async function runSnapshot(args, deps = defaultDeps()) {
  const quiet = /^(1|true|yes)$/i.test(String(deps.env.RULERIQ_QUIET ?? ""));
  const keys = resolveKeys(deps.env, deps.fileEnv);
  if (Object.keys(keys).length === 0) {
    return { isError: true, text: "No AI keys found. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY or PERPLEXITY_API_KEY in the environment or a .env file, then try again. Nothing was sent." };
  }
  const runs = Math.min(5, Math.max(1, Math.floor(args.runs ?? 3)));
  const maxUsd = Math.min(50, Math.max(0.1, Number(args.maxUsd ?? 3)));
  let questions = (args.questions ?? []).map((q) => String(q).trim()).filter(Boolean);
  if (questions.length === 0) {
    try {
      questions = await deps.fetchQuestions(cleanDomain(args.domain));
    } catch (error) {
      return { isError: true, text: `Could not build buyer questions (${error.message}). Pass your own \`questions\` to run fully on this machine.` };
    }
  }
  const full = await deps.fullScoreModule();
  const givenPrices = (Array.isArray(args.prices) ? args.prices : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const fetchSite = givenPrices.length === 0 && args.skipSiteFetch !== true;
  const givenReadability = args.siteReadability === undefined || args.siteReadability === null ? NaN : Number(args.siteReadability);
  const runReadability = !Number.isFinite(givenReadability) && args.skipReadability !== true;
  // The price question only pays off when there are prices to check it against.
  const files = buildAuditFiles({ ...args, questions }, { priceQuestion: givenPrices.length || fetchSite ? full.PRICE_QUESTION : undefined });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-snapshot-"));
  try {
    fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify(files.brand));
    fs.writeFileSync(path.join(dir, "questions.json"), JSON.stringify(files.questions));
    const childEnv = { ...deps.env, ...keys };
    const plan = await deps.plan(dir, { runs, env: childEnv });
    const siteSteps = [
      ...(fetchSite ? [`reads ${files.brand.domain} and ${files.brand.domain}/pricing for its prices`] : []),
      ...(runReadability ? ["runs the readability check with npx -y ruleriq-readability"] : []),
    ];
    const skipped = [
      ...(!givenPrices.length && !fetchSite ? ["Prices right"] : []),
      ...(!Number.isFinite(givenReadability) && !runReadability ? ["Readability"] : []),
    ];
    if (!args.confirmSpend) {
      return {
        text: `Plan: ${plan.questions} questions${files.questions.some((q) => q.id === "qp1") ? " (including 1 price question)" : ""} x ${runs} runs on ${plan.withKey.length} engine(s) (${plan.withKey.join(", ") || "none"}) = ${plan.jobs.length} answers, about $${plan.estUsd.toFixed(2)} billed by your providers (stops at $${maxUsd.toFixed(2)}).${plan.missing.length ? ` No key for: ${plan.missing.join(", ")}.` : ""}${siteSteps.length ? ` Once agreed, it also ${siteSteps.join(" and ")} (no AI cost).` : ""}${skipped.length ? ` ${skipped.join(" and ")} will be not available (skipped), so the result will not be a full Score.` : ""} Nothing was sent. Tell the user the cost and call again with confirmSpend true if they agree.`,
      };
    }
    if (plan.withKey.length === 0) return { isError: true, text: "No engine has a key, so there is nothing to ask. Nothing was sent." };
    await deps.runAsk(dir, { runs, maxUsd, env: childEnv });
    const result = await deps.score(dir);
    if (!result.overall.answers) return { isError: true, text: "No answers came back (check the keys and try again). Nothing is stored." };
    // Only now, after the spend is confirmed, anything beyond the AI providers: the site pages and the readability check.
    const host = files.brand.domain;
    let site = null;
    let siteNote;
    if (givenPrices.length) site = full.siteFactsFromPrices(givenPrices, { freePlan: args.freePlan === true });
    else if (fetchSite) {
      site = await deps.sitePrices(host).catch(() => null);
      if (!site) siteNote = `${host} and ${host}/pricing could not be read, so there were no prices to check against`;
    } else siteNote = "skipped (skipSiteFetch), and no `prices` were given";
    let readiness = null;
    let readinessNote;
    if (Number.isFinite(givenReadability)) readiness = givenReadability;
    else if (runReadability) {
      readiness = await deps.siteReadability(host).catch(() => null);
      if (readiness === null) readinessNote = "the readability check (npx -y ruleriq-readability) could not run; pass siteReadability to supply it";
    } else readinessNote = "skipped (skipReadability)";
    const score = await deps.scoreFull(dir, undefined, { site, readiness });
    if (siteNote && score.reasons?.facts) score.reasons.facts = siteNote;
    if (readinessNote && score.reasons?.readiness) score.reasons.readiness = readinessNote;
    const scoreText = full.renderScore(score, { title: full.SCORE_TITLE });
    return {
      text: renderSnapshot(result, { quiet, scoreText }),
      structured: { score: { title: full.SCORE_TITLE, ...score }, ...result, answers: undefined, cells: undefined },
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function runScoreFolder(args, deps = defaultDeps()) {
  const dir = path.resolve(String(args.dir ?? ""));
  for (const f of ["brand.json", "questions.json"]) {
    if (!fs.existsSync(path.join(dir, f))) return { isError: true, text: `${f} not found in ${dir}. This tool scores a folder the ai-visibility-audit skill wrote (brand.json, questions.json, answers/).` };
  }
  const answersDir = args.answersDir ? path.resolve(String(args.answersDir)) : undefined;
  let result;
  try {
    result = await deps.score(dir, answersDir);
  } catch (error) {
    return { isError: true, text: `Could not score ${dir} (${error.message}).` };
  }
  if (!result.overall.answers) return { isError: true, text: `No answer files found under ${answersDir ?? path.join(dir, "answers")} (expected <engine>/<question id>-r<run>.md).` };
  // The Score too, from what the folder holds: brand.json `prices` (and `free_plan`) or site-text.txt for Prices right,
  // site.json (ruleriq-readability --json) for Readability. A part the folder lacks is reported as not available.
  let scoreText;
  let score;
  try {
    const full = await deps.fullScoreModule();
    score = await deps.scoreFull(dir, answersDir);
    scoreText = full.renderScore(score, { title: full.SCORE_TITLE });
    if (!score.full) scoreText += "\nTo measure the rest, put the brand's monthly prices in brand.json (\"prices\": [..], \"free_plan\": true|false) or its pricing text in site-text.txt, add a branded price question (\"branded\": true) with its answers, and save `npx -y ruleriq-readability <url> --json` as site.json.";
    score = { title: full.SCORE_TITLE, ...score };
  } catch (error) {
    scoreText = `RulerIQ Score (single check): not available (${error.message}).`;
  }
  return { text: renderSnapshot(result, { quiet: true, scoreText }), structured: { ...(score ? { score } : {}), ...result, answers: undefined, cells: undefined } };
}

export async function runMineQuestions(args, deps = defaultDeps()) {
  const paths = (Array.isArray(args.paths) ? args.paths : []).map((p) => String(p).trim()).filter(Boolean);
  if (paths.length === 0) return { isError: true, text: "Give at least one file or folder of transcripts, tickets or threads in `paths`." };
  const argv = [...paths.map((p) => path.resolve(p)), "--json"];
  if (args.brand) argv.push("--brand", String(args.brand));
  if (Array.isArray(args.ourTerms) && args.ourTerms.length) argv.push("--our-terms", args.ourTerms.join(","));
  if (args.top) argv.push("--top", String(Math.min(200, Math.max(1, Math.floor(Number(args.top))))));
  let result;
  try {
    result = JSON.parse(await deps.mineQuestions(argv));
  } catch (error) {
    return { isError: true, text: error.message };
  }
  return { text: await deps.renderMined(result), structured: result };
}

const TOOLS = { [TOOL_NAME]: runSnapshot, [SCORE_FOLDER_TOOL_NAME]: runScoreFolder, [MINE_TOOL_NAME]: runMineQuestions };

/** One JSON-RPC message in, one response (or null for notifications) out. */
export async function handleMessage(message, deps = defaultDeps()) {
  const { id, method, params } = message;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
  if (method === "initialize") {
    return ok({ protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ruleriq-local", version: LOCAL_VERSION } });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: [TOOL, SCORE_FOLDER_TOOL, MINE_TOOL] });
  if (method === "tools/call") {
    const run = TOOLS[params?.name];
    if (!run) return fail(-32602, `Unknown tool ${params?.name}.`);
    try {
      const out = await run(params.arguments ?? {}, deps);
      return ok({ content: [{ type: "text", text: out.text }], ...(out.structured ? { structuredContent: JSON.parse(JSON.stringify(out.structured)) } : {}), ...(out.isError ? { isError: true } : {}) });
    } catch (error) {
      return ok({ content: [{ type: "text", text: `Could not run ${params.name}: ${error.message}` }], isError: true });
    }
  }
  if (id === undefined) return null;
  return fail(-32601, `Method not found: ${method}`);
}

function main(argv) {
  const flag = argv.indexOf("--env-file");
  const envFile = flag === -1 ? findEnvFile({ env: process.env }) : argv[flag + 1];
  const deps = { ...defaultDeps(), fileEnv: envFile ? readEnvFile(envFile) : {} };
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      return;
    }
    const response = await handleMessage(message, deps);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });
  const found = Object.keys(resolveKeys(process.env, deps.fileEnv));
  process.stderr.write(`ruleriq-local ${LOCAL_VERSION}: ${found.length} engine key(s) found${envFile ? ` (env file ${path.basename(envFile)})` : ""}. Nothing is stored.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
