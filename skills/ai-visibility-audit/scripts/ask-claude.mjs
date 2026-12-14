#!/usr/bin/env node
// Asks the audit's questions as separate Claude Code runs, using the user's Claude plan and no API key.
// Zero dependencies, Node 20.6+.
//
//   node ask-claude.mjs <audit-dir> [--runs 3] [--ids q01,q02] [--first 12] [--answers <dir>]
//                                 [--claude <path to claude binary>] [--timeout 240] [--yes]
//
// Each question is asked in its own empty temporary folder, one request at a time, with no MCP servers
// (--strict-mcp-config), no user or local settings or plugins (--setting-sources project, and the folder has no
// project settings) and no skills (--disable-slash-commands), so the user's setup is not part of the answer. Not
// proven for the user-level ~/.claude/CLAUDE.md: if the brand is in it, check the answers for leakage. The target file name is fixed before the call starts, so an answer can
// never be saved under another question's id. Answers go to <answers>/claude/<id>-r<run>.md, ready for
// score.mjs. Existing answer files are kept, so a stopped run resumes where it left off.
//
// Without --yes this only prints the plan. A Pro plan can hit its 5-hour Claude limit around 40-80 requests,
// so start with --first 12 when unsure.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const DEFAULT_TIMEOUT_S = 240;
const MIN_ANSWER_CHARS = 200;
const LIMIT_RE = /hit your .*limit|usage limit|limit · resets|rate limit/i;
const AUTH_RE = /not logged in|please run \/login|invalid api key|authentication/i;
const KEY_ENVS = ["OPENAI_API_KEY", "PERPLEXITY_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"];

// Flags that exist in `claude --help` (checked 2026-12-13). The prompt stays the argument right after -p.
export const ISOLATION_FLAGS = [
  "--strict-mcp-config",
  "--setting-sources",
  "project",
  "--disable-slash-commands",
  "--allowedTools",
  "WebSearch,WebFetch",
];

// The question text is untrusted input, so it is passed as one spawn argument, never through a shell.
export function askPrompt(question) {
  return `${question} Answer as you would for someone asking this. Search the web if you normally would. End with the URLs you used.`;
}

// decide what a finished `claude -p` call produced. A long, successful answer may mention authentication or
// rate limits as a subject; only short output (or a failed exit) is treated as a usage/login message.
export function classifyOutput(code, stdout = "", stderr = "") {
  const text = `${stdout}\n${stderr}`;
  const short = stdout.trim().length < MIN_ANSWER_CHARS;
  if (code !== 0 || short) {
    if (LIMIT_RE.test(text)) return "limit";
    if (AUTH_RE.test(text)) return "auth";
  }
  if (code !== 0 || short) return "error";
  return "ok";
}

const BUYING_CUES = [
  [/\b(alternatives?|vs\.?|versus|compared? to|comparison|pricing|price|cost|cheapest|cheaper|free plan)\b/i, 3],
  [/\b(best|top|which|recommend\w*|should (?:i|we) (?:use|choose|pick|buy))\b/i, 2],
];

/**
 * How close a question is to a buying decision, from its kind and its wording. Fact checks that name the brand
 * rank last (they are not scored). Used only by --first N; a rough rule, not a model.
 */
export function buyingScore(question) {
  if (question.branded === true || question.kind === "branded") return -1;
  const cue = Math.max(0, ...BUYING_CUES.filter(([re]) => re.test(question.text || "")).map(([, n]) => n));
  return cue + (question.kind === "comparison" ? 2 : question.kind === "discovery" ? 1 : 0);
}

export function planClaude(dir, { runs = 3, ids, first, answersDir = path.join(dir, "answers") } = {}) {
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  if (!Array.isArray(questions) || questions.length === 0) throw new Error("questions.json must be a non-empty array");
  const wanted = ids?.length ? new Set(ids) : null;
  const unknownIds = wanted ? ids.filter((id) => !questions.some((q) => q.id === id)) : [];
  let selected = wanted ? questions.filter((q) => wanted.has(q.id)) : questions;
  // --first N takes the N questions closest to buying (comparison, price, alternatives, best), ties in file order.
  if (!wanted && first !== undefined) {
    selected = selected
      .map((q, i) => ({ q, i, s: buyingScore(q) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, first)
      .map((x) => x.q);
  }
  const jobs = [];
  for (const q of selected) {
    for (let r = 1; r <= runs; r++) {
      const file = path.join(answersDir, "claude", `${q.id}-r${r}.md`);
      if (!fs.existsSync(file)) jobs.push({ question: q, run: r, file });
    }
  }
  return {
    questions: questions.length,
    selected: selected.length,
    ids: selected.map((q) => q.id),
    jobs,
    requestCount: jobs.length,
    unknownIds,
  };
}

function childEnv() {
  const env = { ...process.env };
  for (const key of KEY_ENVS) delete env[key];
  return env;
}

function firstLine(text) {
  return text.split("\n").map((s) => s.trim()).find(Boolean) ?? "";
}

function resetTime(text) {
  return text.match(/\bresets?\s+([^\n]+)/i)?.[1]?.trim();
}

function runClaude(claudePath, prompt, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer;
    let killTimer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve(result);
    };
    let child;
    try {
      child = spawn(claudePath, ["-p", prompt, ...ISOLATION_FLAGS], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        env: childEnv(),
      });
    } catch (err) {
      resolve({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) });
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));
    child.on("error", (err) => finish({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) }));
    child.on("close", (code, signal) => finish({ code, signal, stdout, stderr, timedOut }));
  });
}

async function main(argv) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log(
      "Usage: node ask-claude.mjs <audit-dir> [--runs 3] [--ids q01,q02] [--first 12] [--answers <dir>] [--claude <path>] [--timeout 240] [--yes]",
    );
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const runs = Number(flag("--runs") ?? 3);
  const first = flag("--first") !== undefined ? Number(flag("--first")) : undefined;
  const ids = flag("--ids")?.split(",").map((s) => s.trim()).filter(Boolean);
  const answersDir = flag("--answers") ? path.resolve(flag("--answers")) : path.join(dir, "answers");
  const claudePath = flag("--claude") ?? "claude";
  const timeoutS = Number(flag("--timeout") ?? DEFAULT_TIMEOUT_S);

  if (!Number.isInteger(runs) || runs < 1) {
    console.error("--runs must be a whole number of at least 1");
    return 1;
  }
  if (first !== undefined && (!Number.isInteger(first) || first < 1)) {
    console.error("--first must be a whole number of at least 1");
    return 1;
  }
  if (first !== undefined && ids) {
    console.error("Use --ids or --first, not both.");
    return 1;
  }
  if (!Number.isFinite(timeoutS) || timeoutS < 1) {
    console.error("--timeout must be a number of seconds");
    return 1;
  }

  let p;
  try {
    p = planClaude(dir, { runs, ids, first, answersDir });
  } catch (err) {
    console.error(String(err.message ?? err));
    return 1;
  }
  if (p.unknownIds.length) {
    console.error(`Unknown question ids: ${p.unknownIds.join(", ")}`);
    return 1;
  }

  const scoreCommand = `node score.mjs ${dir}${flag("--answers") ? ` --answers ${flag("--answers")}` : ""}`;
  const questionCount =
    p.ids.length === p.questions
      ? `${p.questions} question${p.questions === 1 ? "" : "s"}`
      : `${p.ids.length} of ${p.questions} questions`;

  if (p.requestCount === 0) {
    console.log(`All answers already saved for ${questionCount} × ${runs} runs.`);
    console.log(`Next: ${scoreCommand}`);
    return 0;
  }

  console.log(`${p.requestCount} answers to collect (${questionCount} × ${runs} run${runs === 1 ? "" : "s"}, existing files kept).`);
  console.log(`Questions: ${p.ids.join(", ")}`);
  console.log(
    `Uses your Claude plan, not an API key. About ${p.requestCount} request${p.requestCount === 1 ? "" : "s"}; a Pro plan can hit its 5-hour limit around 40–80 requests. Start with --first 12 (the 12 closest to buying) if unsure.`,
  );
  if (!argv.includes("--yes")) {
    console.log("Nothing was sent. Re-run with --yes once the user has agreed to use their plan.");
    return 0;
  }

  let saved = 0;
  let failed = 0;
  for (const job of p.jobs) {
    const label = `${job.question.id} run ${job.run}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-ask-"));
    try {
      const r = await runClaude(claudePath, askPrompt(job.question.text), tmpDir, timeoutS * 1000);
      if (r.spawnError) {
        console.error(`Could not start ${claudePath}: ${r.spawnError}`);
        return 2;
      }
      const kind = classifyOutput(r.code, r.stdout, r.stderr);
      const text = `${r.stdout}\n${r.stderr}`;
      if (kind === "limit" || kind === "auth") {
        console.log(`${label}: stopped (${kind === "limit" ? "plan limit" : "not signed in"}).`);
        const line = firstLine(text);
        if (line) console.log(line);
        const reset = resetTime(text);
        if (reset) console.log(`Resets: ${reset}`);
        console.log("Re-run the same command later to continue; answers already saved are kept.");
        return 3;
      }
      if (kind === "error") {
        failed++;
        const why = r.timedOut ? `timed out after ${timeoutS}s` : firstLine(text) || `exit ${r.code}`;
        console.log(`${label}: failed (${why})`);
        continue;
      }
      const answer = r.stdout.trim();
      const tmpFile = `${job.file}.tmp`;
      try {
        fs.mkdirSync(path.dirname(job.file), { recursive: true });
        fs.writeFileSync(tmpFile, `${answer}\n`);
        fs.renameSync(tmpFile, job.file);
      } catch (err) {
        fs.rmSync(tmpFile, { force: true });
        failed++;
        console.log(`${label}: failed (could not save: ${String(err.message ?? err)})`);
        continue;
      }
      saved++;
      console.log(`${label}: saved`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  console.log(`Done. ${saved} saved${failed ? `, ${failed} failed (re-run to retry them)` : ""}.`);
  console.log(`Next: ${scoreCommand}`);
  return failed ? 2 : 0;
}

if (process.argv[1]?.endsWith("ask-claude.mjs")) {
  main(process.argv.slice(2)).then((code) => (process.exitCode = code));
}
