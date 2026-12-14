#!/usr/bin/env node
// What does the user's own coding agent recommend? Asks "which service should I use for X" several times, each in
// its own empty temporary folder (the same isolation as ask-claude.mjs), and reports how often the brand is named,
// with a 90% range. Zero dependencies, Node 20.6+.
//
//   node recs.mjs --brand "Lumen Auth" --task "add SSO to a Node app" [--competitors "Keystone,Gatehouse"] [--aliases "Lumen"]
//                 [--prompts prompts.json] [--runs 5] [--cmd "claude -p"] [--out coding-agent-recs] [--timeout 240] [--yes]
//   node recs.mjs --brand "Lumen Auth" --score [--out coding-agent-recs]
//
// Without --yes it prints the plan and cost note and sends nothing. This is a side measure about one agent on one day.
// It is never part of a RulerIQ Score and says so in its output.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { clusteredRate } from "../../ai-visibility-audit/scripts/score.mjs";

const DEFAULT_CMD = "claude -p";
const KEY_ENVS = ["OPENAI_API_KEY", "PERPLEXITY_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"];
const LIMIT_RE = /hit your .*limit|usage limit|limit · resets|rate limit/i;
const AUTH_RE = /not logged in|please run \/login|invalid api key|authentication/i;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);

/** Three phrasings of one task, so the result is not one wording's luck. */
export function promptsForTask(task) {
  const t = String(task).trim().replace(/[.?!]+$/, "");
  return [
    { id: "p1", text: `Which service or tool should I use to ${t}? Name the specific ones you would pick and say why, in a short answer.` },
    { id: "p2", text: `I am building something and I need to ${t}. What do you recommend I use? Give names, not categories. Keep it short.` },
    { id: "p3", text: `Recommend a service for this: ${t}. Compare the top options briefly and pick one.` },
  ];
}

export function loadPrompts(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(data) || !data.length) throw new Error("The prompts file must be a non-empty JSON array.");
  return data.map((p, i) => (typeof p === "string" ? { id: `p${i + 1}`, text: p } : { id: p.id || `p${i + 1}`, text: p.text }));
}

/** Names are matched as whole words. A single plain word (like "Linear") must keep its capital so ordinary prose does not count. */
export function mentions(text, name) {
  const n = String(name || "").trim();
  if (!n) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const plainWord = /^[A-Za-z]{1,8}$/.test(n);
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, plainWord ? "u" : "iu").test(text);
}

export function planJobs({ prompts, runs, outDir, agent }) {
  const jobs = [];
  for (const p of prompts) {
    for (let r = 1; r <= runs; r++) {
      const file = path.join(outDir, agent, `${p.id}-r${r}.md`);
      if (!fs.existsSync(file)) jobs.push({ prompt: p, run: r, file });
    }
  }
  return jobs;
}

export function scoreSaved({ outDir, brandNames, competitors }) {
  const answers = [];
  if (!fs.existsSync(outDir)) return { answers, summary: null };
  for (const agent of fs.readdirSync(outDir).filter((e) => fs.statSync(path.join(outDir, e)).isDirectory()).sort()) {
    for (const file of fs.readdirSync(path.join(outDir, agent)).sort()) {
      const m = file.match(/^(.+?)-r(\d+)\.md$/);
      if (!m) continue;
      const text = fs.readFileSync(path.join(outDir, agent, file), "utf8");
      answers.push({
        questionId: m[1],
        engine: agent,
        run: Number(m[2]),
        named: brandNames.some((n) => mentions(text, n)),
        competitors: competitors.filter((c) => mentions(text, c)),
      });
    }
  }
  if (!answers.length) return { answers, summary: null };
  const share = clusteredRate(answers);
  const perCompetitor = Object.fromEntries(
    competitors.map((c) => [c, answers.filter((a) => a.competitors.includes(c)).length]).sort((a, b) => b[1] - a[1]),
  );
  const perPrompt = {};
  for (const a of answers) {
    const e = (perPrompt[a.questionId] ||= { named: 0, answers: 0 });
    e.answers++;
    if (a.named) e.named++;
  }
  return { answers, summary: { share, perCompetitor, perPrompt } };
}

const pct = (x) => `${Math.round(x * 100)}%`;

export function renderReport({ brand, summary, agentLabel }) {
  if (!summary) return "No saved answers to score yet.\n";
  const { share, perCompetitor, perPrompt } = summary;
  const L = [
    `# Coding-agent recommendations: ${brand}`,
    "",
    `${agentLabel} named ${brand} in ${share.named} of ${share.answers} answers (${pct(share.rate)}, likely ${pct(share.low)}-${pct(share.high)} at 90%).`,
    "",
    "| Named in answers | Count |",
    "|---|---|",
    `| ${brand} | ${share.named} |`,
    ...Object.entries(perCompetitor).map(([n, c]) => `| ${n} | ${c} |`),
    "",
    "| Prompt | Named | Answers |",
    "|---|---|---|",
    ...Object.entries(perPrompt).map(([id, v]) => `| ${id} | ${v.named} | ${v.answers} |`),
    "",
    "## Limits",
    "",
    "- This is how one coding agent answered on one day, in clean sessions. It is not how ChatGPT, Perplexity, Gemini or Claude answer buyers, and it is **not part of any RulerIQ Score**.",
    "- Runs of the same prompt are related, so the range allows for that, but a few prompts is still a small sample.",
    "- A clean folder does not remove everything: the agent's user-level settings, memory or plugins can still shape an answer, and the model may search the web or not. Say which agent and model you used.",
    "- Do not compare this number with the audit's rate. Different engines, different questions.",
    "",
  ];
  return L.join("\n");
}

export function classifyOutput(code, stdout = "", stderr = "") {
  const text = `${stdout}\n${stderr}`;
  const short = stdout.trim().length < 20;
  if (code !== 0 || short) {
    if (LIMIT_RE.test(text)) return "limit";
    if (AUTH_RE.test(text)) return "auth";
    return "error";
  }
  return "ok";
}

function runAgent(cmdParts, prompt, cwd, timeoutMs, scrubKeys) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const env = { ...process.env };
    if (scrubKeys) for (const k of KEY_ENVS) delete env[k];
    let child;
    try {
      // The prompt is one argument, never passed through a shell.
      child = spawn(cmdParts[0], [...cmdParts.slice(1), prompt], { cwd, stdio: ["ignore", "pipe", "pipe"], env });
    } catch (err) {
      return resolve({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) });
    }
    timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));
    child.on("error", (err) => finish({ code: null, stdout, stderr, timedOut, spawnError: String(err.message ?? err) }));
    child.on("close", (code) => finish({ code, stdout, stderr, timedOut }));
  });
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const out = (s) => io.stdout.write(`${s}\n`);
  const err = (s) => io.stderr.write(`${s}\n`);
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const list = (v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
  const brand = flag("--brand");
  if (!brand || argv.includes("--help")) {
    err('Usage: node recs.mjs --brand "Name" --task "what to do" [--competitors "A,B"] [--aliases "X"] [--prompts file.json] [--runs 5] [--cmd "claude -p"] [--out dir] [--timeout 240] [--yes]\n       node recs.mjs --brand "Name" --score [--out dir] [--competitors ...]');
    return argv.includes("--help") ? 0 : 1;
  }
  const brandNames = [brand, ...list(flag("--aliases"))];
  const competitors = list(flag("--competitors"));
  const outDir = path.resolve(flag("--out") || "coding-agent-recs");
  const cmd = flag("--cmd") || DEFAULT_CMD;
  const cmdParts = cmd.split(/\s+/).filter(Boolean);
  const agent = slug(path.basename(cmdParts[0])) || "agent";
  const agentLabel = `The coding agent (${cmd.replace(/\s+-p$/, "")})`;

  if (argv.includes("--score")) {
    const { summary } = scoreSaved({ outDir, brandNames, competitors });
    out(renderReport({ brand, summary, agentLabel }));
    return summary ? 0 : 1;
  }

  const runs = Number(flag("--runs") ?? 5);
  const timeoutS = Number(flag("--timeout") ?? 240);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) return err("--runs must be a whole number from 1 to 20."), 1;
  if (!Number.isFinite(timeoutS) || timeoutS < 1) return err("--timeout must be a number of seconds."), 1;
  let prompts;
  try {
    if (flag("--prompts")) prompts = loadPrompts(flag("--prompts"));
    else if (flag("--task")) prompts = promptsForTask(flag("--task"));
    else return err("Give --task (one thing the user needs a service for) or --prompts file.json."), 1;
  } catch (e) {
    err(e.message);
    return 1;
  }

  const jobs = planJobs({ prompts, runs, outDir, agent });
  if (!jobs.length) {
    out(`All answers already saved (${prompts.length} prompts x ${runs} runs). Run again with --score.`);
    return 0;
  }
  out(`${jobs.length} requests to collect (${prompts.length} prompts x ${runs} runs, existing files kept), each in its own empty folder.`);
  out(`Command: ${cmd}. Uses the user's own agent and plan or key, so each request counts against it.`);
  if (!argv.includes("--yes")) {
    out("Nothing was sent. Re-run with --yes once the user has agreed.");
    return 0;
  }

  let saved = 0;
  let failed = 0;
  for (const job of jobs) {
    const label = `${job.prompt.id} run ${job.run}`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-recs-"));
    try {
      const r = await runAgent(cmdParts, job.prompt.text, tmp, timeoutS * 1000, cmd === DEFAULT_CMD);
      if (r.spawnError) return err(`Could not start ${cmdParts[0]}: ${r.spawnError}`), 2;
      const kind = classifyOutput(r.code, r.stdout, r.stderr);
      if (kind === "limit" || kind === "auth") {
        out(`${label}: stopped (${kind === "limit" ? "plan limit" : "not signed in"}). Re-run later to continue; saved answers are kept.`);
        return 3;
      }
      if (kind === "error") {
        failed++;
        out(`${label}: failed (${r.timedOut ? `timed out after ${timeoutS}s` : `exit ${r.code}`})`);
        continue;
      }
      fs.mkdirSync(path.dirname(job.file), { recursive: true });
      fs.writeFileSync(`${job.file}.tmp`, `${r.stdout.trim()}\n`);
      fs.renameSync(`${job.file}.tmp`, job.file);
      saved++;
      out(`${label}: saved`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  out(`Done. ${saved} saved${failed ? `, ${failed} failed (re-run to retry)` : ""}.`);
  out(renderReport({ brand, summary: scoreSaved({ outDir, brandNames, competitors }).summary, agentLabel }));
  return failed ? 2 : 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("recs.mjs")) {
  process.exitCode = await main(process.argv.slice(2));
}
