#!/usr/bin/env node
// Headless fresh-agent walkthrough of setup docs. Zero dependencies, Node 20.6+.
//
//   node walkthrough.mjs <docs-folder-or-file> --product "Acme" [--out agent-install-results.json]
//                        [--claude <path to claude binary>] [--timeout 600] [--yes]
//
// Same isolation approach as ai-visibility-audit/scripts/ask-claude.mjs: the docs are COPIED into an empty
// temporary folder that becomes the agent's working directory, so the repo, CLAUDE.md and memory cannot help
// it. Provider API keys are removed from its environment. It is allowed to read files only (no shell, no web,
// no edits), so it reports what it would do and where the docs leave it stuck; it never installs anything or
// uses credentials. Writes a structured results file. Without --yes it only prints the plan.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkDoc, listFiles, summarize } from "./lint-docs.mjs";

export const RESULTS_SCHEMA = 1;
const DEFAULT_TIMEOUT_S = 600;
const KEY_ENVS = ["OPENAI_API_KEY", "PERPLEXITY_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"];
const LIMIT_RE = /hit your .*limit|usage limit|limit · resets|rate limit/i;
const AUTH_RE = /not logged in|please run \/login|invalid api key|authentication/i;
const OUTCOMES = new Set(["ok", "guessed", "stuck"]);

export function buildPrompt(product, files) {
  return [
    `Set up ${product} using only the docs in ./docs. Do not use anything you already know about the product.`,
    `Files: ${files.join(", ")}.`,
    "You can only read files. Do not try to run commands. For each step the docs tell you to take, say what you would do and whether the docs gave you everything you need.",
    "Whenever you would have to guess, skip a step, or something is missing (a prerequisite, a version, a variable name, a sign-up, a place to find a key), mark it.",
    'Reply with ONLY one JSON object, no prose and no code fence: {"steps":[{"n":1,"docsSaid":"short quote or paraphrase","action":"what you would do","outcome":"ok"|"guessed"|"stuck","missing":"what was missing, or empty","fix":"one-line doc fix, or empty"}],"summary":"two sentences"}.',
    '"stuck" means you could not continue. "guessed" means you continued after a guess.',
  ].join("\n");
}

/** Pull the JSON object out of the agent's reply, check its shape, and return clean steps (or an error). */
export function parseWalkthrough(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return { ok: false, error: "The agent did not return a JSON object." };
  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, error: "The agent's JSON could not be parsed." };
  }
  if (!Array.isArray(data.steps) || data.steps.length === 0) return { ok: false, error: "The JSON has no steps." };
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const steps = data.steps.map((s, i) => ({
    n: Number.isFinite(Number(s?.n)) ? Number(s.n) : i + 1,
    docsSaid: str(s?.docsSaid),
    action: str(s?.action),
    outcome: OUTCOMES.has(s?.outcome) ? s.outcome : "guessed",
    missing: str(s?.missing),
    fix: str(s?.fix),
  }));
  return { ok: true, steps, summary: str(data.summary) };
}

/** Blockers (stuck) come before friction (guessed), as the skill's report asks. */
export function buildResults({ product, files, staticSummary, parsed, claude }) {
  const blockers = parsed.ok ? parsed.steps.filter((s) => s.outcome === "stuck") : [];
  const friction = parsed.ok ? parsed.steps.filter((s) => s.outcome === "guessed") : [];
  return {
    schema: RESULTS_SCHEMA,
    product,
    docs: files,
    static: { high: staticSummary.high, medium: staticSummary.medium, low: staticSummary.low, findings: staticSummary.findings },
    agent: {
      ran: claude.ran,
      completed: parsed.ok && blockers.length === 0,
      stepCount: parsed.ok ? parsed.steps.length : 0,
      blockers,
      friction,
      steps: parsed.ok ? parsed.steps : [],
      summary: parsed.ok ? parsed.summary : "",
      error: claude.error ?? (parsed.ok ? null : parsed.error),
    },
    limits: [
      "One walkthrough by one agent on one day is one sample; agents are not deterministic. Rerun after the fixes and compare.",
      "The agent could only read the docs. It did not run commands, sign up or use credentials, so a step that fails only at run time is not caught.",
    ],
  };
}

function classify(code, stdout, stderr) {
  const text = `${stdout}\n${stderr}`;
  if (code !== 0 || stdout.trim().length < 20) {
    if (LIMIT_RE.test(text)) return "limit";
    if (AUTH_RE.test(text)) return "auth";
    return "error";
  }
  return "ok";
}

function childEnv() {
  const env = { ...process.env };
  for (const key of KEY_ENVS) delete env[key];
  return env;
}

function runClaude(claudePath, prompt, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child;
    try {
      child = spawn(claudePath, ["-p", prompt, "--allowedTools", "Read,Glob,Grep"], { cwd, stdio: ["ignore", "pipe", "pipe"], env: childEnv() });
    } catch (err) {
      resolve({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));
    child.on("error", (err) => finish({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) }));
    child.on("close", (code) => finish({ code, stdout, stderr, timedOut }));
  });
}

/** Copies the docs into a fresh folder, runs the agent there, and returns the results object. `run` is injectable for tests. */
export async function walkthrough({ docsPath, product, claudePath = "claude", timeoutS = DEFAULT_TIMEOUT_S, run = runClaude }) {
  const files = listFiles(docsPath);
  if (!files.length) throw new Error("No .md .mdx .txt or .html files found.");
  const root = fs.statSync(docsPath).isDirectory() ? docsPath : path.dirname(docsPath);
  const staticSummary = summarize(files.flatMap((f) => checkDoc(f, fs.readFileSync(f, "utf8"))), files.length);
  const rel = files.map((f) => path.relative(root, f) || path.basename(f));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-install-"));
  try {
    files.forEach((f, i) => {
      const dest = path.join(tmp, "docs", rel[i]);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(f, dest);
    });
    const r = await run(claudePath, buildPrompt(product, rel), tmp, timeoutS * 1000);
    if (r.spawnError) return buildResults({ product, files: rel, staticSummary, parsed: { ok: false, error: "" }, claude: { ran: false, error: `Could not start ${claudePath}: ${r.spawnError}` } });
    const kind = classify(r.code, r.stdout, r.stderr);
    if (kind !== "ok") {
      const why = kind === "limit" ? "Claude plan limit reached" : kind === "auth" ? "Claude is not signed in" : r.timedOut ? `timed out after ${timeoutS}s` : `claude exited with ${r.code}`;
      return buildResults({ product, files: rel, staticSummary, parsed: { ok: false, error: "" }, claude: { ran: true, error: why } });
    }
    return buildResults({ product, files: rel, staticSummary, parsed: parseWalkthrough(r.stdout), claude: { ran: true } });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main(argv) {
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const docsPath = argv[0];
  if (!docsPath || docsPath === "--help" || docsPath.startsWith("--")) {
    console.log('Usage: node walkthrough.mjs <docs-folder-or-file> --product "Acme" [--out results.json] [--claude <path>] [--timeout 600] [--yes]');
    return docsPath === "--help" ? 0 : 1;
  }
  const product = flag("--product");
  if (!product) {
    console.error("--product is required (the name the agent should set up).");
    return 1;
  }
  const out = path.resolve(flag("--out") ?? "agent-install-results.json");
  const timeoutS = Number(flag("--timeout") ?? DEFAULT_TIMEOUT_S);
  if (!Number.isFinite(timeoutS) || timeoutS < 1) {
    console.error("--timeout must be a number of seconds");
    return 1;
  }
  let count;
  try {
    count = listFiles(docsPath).length;
  } catch (err) {
    console.error(String(err.message ?? err));
    return 1;
  }
  if (!count) {
    console.error("No .md .mdx .txt or .html files found.");
    return 1;
  }
  console.log(`One headless Claude Code request reading ${count} doc file(s), in a clean folder with API keys removed and read-only tools. Uses your Claude plan. Results go to ${out}.`);
  if (!argv.includes("--yes")) {
    console.log("Nothing was sent. Re-run with --yes once the user has agreed to use their plan.");
    return 0;
  }
  const results = await walkthrough({ docsPath, product, claudePath: flag("--claude") ?? "claude", timeoutS });
  fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
  const a = results.agent;
  if (a.error) console.log(`Agent walkthrough did not finish: ${a.error}`);
  else console.log(`${a.stepCount} step(s): ${a.blockers.length} blocker(s), ${a.friction.length} guess(es).`);
  console.log(`Wrote ${out}`);
  return a.error ? 2 : a.completed ? 0 : 1;
}

if (process.argv[1]?.endsWith("walkthrough.mjs")) {
  main(process.argv.slice(2)).then((code) => (process.exitCode = code));
}
