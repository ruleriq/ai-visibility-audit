#!/usr/bin/env node
// Self-hosted RulerIQ MCP server: the open-source rung. Zero dependencies, Node 20.6+.
//
// It runs ONE visibility check on your machine with your own AI keys and tells you where you stand today:
// the share of buyer-question answers that name you with a 90% range, who is named instead, which of your
// pages the answers cite, and why each lost question was lost. It keeps nothing: the answers are written to a
// temporary folder, scored, and the folder is deleted. That is a snapshot by design.
//
//   node mcp/ruleriq-local.mjs [--env-file .env]
//
// Keys come from the environment or a .env file (same lookup as the bridge): OPENAI_API_KEY, ANTHROPIC_API_KEY,
// GEMINI_API_KEY, PERPLEXITY_API_KEY. An engine without a key is skipped. Nothing is sent anywhere except to
// the providers you hold keys for. The one optional exception: if you do not pass your own `questions`, the
// domain is sent to ruleriq.com's free question builder. Pass `questions` to stay fully local.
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
const MINE_SCRIPT = path.join(HERE, "..", "skills", "buyer-question-mining", "scripts", "mine.mjs");

export const LOCAL_VERSION = "0.2.0";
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
    "Runs one AI visibility check on this machine with the user's own AI keys: how often ChatGPT, Perplexity, Gemini and Claude name the brand across buyer questions (3 runs each, 90% range), who is named instead, which of the brand's pages are cited and why each lost question was lost. Keeps nothing: it is a snapshot. Call it first with confirmSpend omitted to get the question count and a cost estimate, tell the user, and only call it again with confirmSpend true once they agree. Without `questions`, only the domain is sent to ruleriq.com's free question builder; pass `questions` to stay fully local.",
  inputSchema: {
    type: "object",
    properties: {
      domain: { type: "string", description: "The brand's site, for example acme.com." },
      brand: { type: "string", description: "The brand name as buyers say it. Defaults to the domain's first label." },
      aliases: { type: "array", items: { type: "string" }, description: "Other names the brand goes by." },
      competitors: { type: "array", items: { type: "string" }, description: "Competitor names to look for in the answers." },
      questions: { type: "array", items: { type: "string" }, description: "Your own buyer questions. Leave out to use RulerIQ's free question builder." },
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
    "Scores an AI visibility audit folder that is already on this machine (brand.json, questions.json and answers/<engine>/<question>-r<run>.md, as the ai-visibility-audit skill writes them). Same scorer as the skill's score.mjs: how often the brand is named with a 90% range per engine, who is named instead, cited domains and why each lost question was lost. Makes no network or AI calls and spends nothing.",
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

export function buildAuditFiles({ domain, brand, aliases = [], competitors = [], questions }) {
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
    questions: questions.map((text, i) => ({ id: `q${String(i + 1).padStart(2, "0")}`, text: String(text), words: "category" })),
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const range = (r) => (r.answers ? `${r.named}/${r.answers} (${pct(r.rate)}, likely ${pct(r.low)} to ${pct(r.high)})` : "no answers");

export function renderSnapshot(result, { quiet = false } = {}) {
  const lines = [`${result.brand}: named in ${range(result.overall)} of the scored answers (90% range).`];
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
  const files = buildAuditFiles({ ...args, questions });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-snapshot-"));
  try {
    fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify(files.brand));
    fs.writeFileSync(path.join(dir, "questions.json"), JSON.stringify(files.questions));
    const childEnv = { ...deps.env, ...keys };
    const plan = await deps.plan(dir, { runs, env: childEnv });
    if (!args.confirmSpend) {
      return {
        text: `Plan: ${plan.questions} questions x ${runs} runs on ${plan.withKey.length} engine(s) (${plan.withKey.join(", ") || "none"}) = ${plan.jobs.length} answers, about $${plan.estUsd.toFixed(2)} billed by your providers (stops at $${maxUsd.toFixed(2)}).${plan.missing.length ? ` No key for: ${plan.missing.join(", ")}.` : ""} Nothing was sent. Tell the user the cost and call again with confirmSpend true if they agree.`,
      };
    }
    if (plan.withKey.length === 0) return { isError: true, text: "No engine has a key, so there is nothing to ask. Nothing was sent." };
    await deps.runAsk(dir, { runs, maxUsd, env: childEnv });
    const result = await deps.score(dir);
    if (!result.overall.answers) return { isError: true, text: "No answers came back (check the keys and try again). Nothing is stored." };
    return { text: renderSnapshot(result, { quiet }), structured: { ...result, answers: undefined, cells: undefined } };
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
  return { text: renderSnapshot(result, { quiet: true }), structured: { ...result, answers: undefined, cells: undefined } };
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
