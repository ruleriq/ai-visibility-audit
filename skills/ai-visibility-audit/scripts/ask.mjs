#!/usr/bin/env node
// Asks the audit's questions on ChatGPT, Perplexity, Gemini and Claude through their APIs, with web search on,
// using the user's own API keys. Zero dependencies, Node 20.6+ (for --env-file).
//
//   node --env-file=.env ask.mjs <audit-dir> [--runs 3] [--engines chatgpt,perplexity,gemini,claude]
//                                [--answers <dir>] [--max-usd 10] [--yes-spend]
//
// Keys are read from the environment only (OPENAI_API_KEY, PERPLEXITY_API_KEY, GEMINI_API_KEY,
// ANTHROPIC_API_KEY) and never printed or written. An engine without a key is skipped.
// Without --yes-spend it only prints the plan and an estimated cost. Existing answer files are kept, so a
// stopped run resumes where it left off. Answers are written to <answers>/<engine>/<id>-r<run>.md with the
// cited URLs listed at the end, ready for score.mjs.
//
// API answers are close to, but not the same as, what the consumer apps show a logged-in buyer.

import fs from "node:fs";
import path from "node:path";

export const ENGINES = {
  chatgpt: { env: "OPENAI_API_KEY", label: "ChatGPT (OpenAI API, gpt-6-luna + web search)", estUsd: 0.02 },
  perplexity: { env: "PERPLEXITY_API_KEY", label: "Perplexity (API, sonar + web search)", estUsd: 0.015 },
  gemini: { env: "GEMINI_API_KEY", label: "Gemini (API, gemini-3.6-flash + Google Search)", estUsd: 0.04 },
  claude: { env: "ANTHROPIC_API_KEY", label: "Claude (API, claude-haiku-5-5 + web search)", estUsd: 0.04 },
};

const TIMEOUT_MS = 90_000;
// Default spending cap. A full 25-question audit (3 runs, 4 engines) estimates about $8.60, so it fits under the cap.
export const DEFAULT_MAX_USD = 10;

/** An HTTP error from a provider. `status` lets the caller tell a retryable 429/5xx from a bad request. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MAX_ATTEMPTS = 3;
const retryable = (err) =>
  err instanceof HttpError ? err.status === 429 || err.status >= 500 : err?.name === "AbortError" || err?.name === "TypeError" || /fetch failed|ECONN|ETIMEDOUT|network/i.test(String(err?.message));
// A request the provider answered with an HTTP error, or never received, was not billed. A timeout may have been.
const nonBillable = (err) => err instanceof HttpError || (err?.name === "TypeError" && !/abort/i.test(String(err?.message)));

async function post(url, body, headers, secret) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${text.slice(0, 300).split(secret).join("[key]")}`);
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

const uniq = (xs) => [...new Set(xs.filter((u) => typeof u === "string" && /^https?:\/\//.test(u)))];

const ASK = {
  async chatgpt(q, key) {
    const raw = await post(
      "https://api.openai.com/v1/responses",
      { model: "gpt-6-luna", tools: [{ type: "web_search" }], input: q, reasoning: { effort: "low" }, max_output_tokens: 4000 },
      { Authorization: `Bearer ${key}` },
      key,
    );
    const text = [];
    const urls = [];
    for (const item of raw.output ?? []) {
      if (item.type !== "message") continue;
      for (const c of item.content ?? []) {
        if (typeof c.text === "string") text.push(c.text);
        for (const a of c.annotations ?? []) urls.push(a.url);
      }
    }
    return { text: text.join("\n"), urls: uniq(urls) };
  },
  async perplexity(q, key) {
    const raw = await post(
      "https://api.perplexity.ai/v1/agent",
      { model: "perplexity/sonar", input: q, tools: [{ type: "web_search" }] },
      { Authorization: `Bearer ${key}` },
      key,
    );
    const text = [];
    const urls = [];
    for (const item of raw.output ?? []) {
      if (item.type === "search_results") for (const r of item.results ?? []) urls.push(r.url);
      if (item.type === "message") {
        for (const c of item.content ?? []) {
          if (typeof c.text === "string") text.push(c.text);
          for (const a of c.annotations ?? []) urls.push(a.url);
        }
      }
    }
    return { text: text.join("\n"), urls: uniq(urls) };
  },
  async gemini(q, key) {
    const raw = await post(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent",
      { contents: [{ parts: [{ text: q }] }], tools: [{ google_search: {} }] },
      { "x-goog-api-key": key },
      key,
    );
    const cand = raw.candidates?.[0] ?? {};
    const text = (cand.content?.parts ?? []).map((p) => p.text ?? "").join("\n");
    const urls = (cand.groundingMetadata?.groundingChunks ?? []).map((c) => c.web?.uri);
    return { text, urls: uniq(urls) };
  },
  async claude(q, key) {
    const messages = [{ role: "user", content: q }];
    const text = [];
    const urls = [];
    for (let i = 0; i < 3; i++) {
      const raw = await post(
        "https://api.anthropic.com/v1/messages",
        {
          model: "claude-haiku-5-5",
          max_tokens: 2000,
          tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
          messages,
        },
        { "x-api-key": key, "anthropic-version": "2023-06-01" },
        key,
      );
      for (const b of raw.content ?? []) {
        if (b.type === "text" && typeof b.text === "string") {
          text.push(b.text);
          for (const c of b.citations ?? []) urls.push(c.url);
        }
        if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) urls.push(r.url);
      }
      if (raw.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: raw.content });
    }
    return { text: text.join(""), urls: uniq(urls) };
  },
};

/**
 * One answer with up to MAX_ATTEMPTS tries, jittered waits between them, on 429, 5xx, timeouts and network errors.
 * Returns { answer, attempts, billable }; `billable` is false only when every failed try was rejected before the
 * provider could have charged for it. Throws the last error (with `.billable` set) when all tries fail.
 */
export async function askWithRetry(engine, question, key, { askers = ASK, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}) {
  let last;
  let billable = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const answer = await askers[engine](question, key);
      if (!answer.text.trim()) throw new Error("empty answer");
      return { answer, attempts: attempt };
    } catch (err) {
      last = err;
      if (!nonBillable(err)) billable = true;
      if (attempt === MAX_ATTEMPTS || !retryable(err)) break;
      await sleep(Math.round(1000 * 2 ** (attempt - 1) * (0.5 + random())));
    }
  }
  last.billable = billable;
  throw last;
}

export function plan(dir, { runs = 3, engines = Object.keys(ENGINES), answersDir = path.join(dir, "answers"), env = process.env } = {}) {
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  const withKey = engines.filter((e) => ENGINES[e] && env[ENGINES[e].env]);
  const missing = engines.filter((e) => ENGINES[e] && !env[ENGINES[e].env]);
  const jobs = [];
  for (const e of withKey)
    for (const q of questions)
      for (let r = 1; r <= runs; r++) {
        const file = path.join(answersDir, e, `${q.id}-r${r}.md`);
        if (!fs.existsSync(file)) jobs.push({ engine: e, question: q, run: r, file });
      }
  const estUsd = jobs.reduce((s, j) => s + ENGINES[j.engine].estUsd, 0);
  return { questions: questions.length, withKey, missing, jobs, estUsd };
}

async function main(argv) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log("Usage: node --env-file=.env ask.mjs <audit-dir> [--runs 3] [--engines chatgpt,perplexity,gemini,claude] [--answers <dir>] [--max-usd 10] [--yes-spend]");
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const runs = Number(flag("--runs") ?? 3);
  const engines = (flag("--engines") ?? Object.keys(ENGINES).join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const answersDir = flag("--answers") ? path.resolve(flag("--answers")) : path.join(dir, "answers");
  const maxUsd = Number(flag("--max-usd") ?? DEFAULT_MAX_USD);
  const p = plan(dir, { runs, engines, answersDir });

  console.log(`Engines with a key: ${p.withKey.map((e) => ENGINES[e].label).join("; ") || "none"}`);
  if (p.missing.length) console.log(`No key (skipped): ${p.missing.map((e) => `${e} (${ENGINES[e].env})`).join(", ")}`);
  console.log(`${p.jobs.length} answers to collect (${p.questions} questions × ${runs} runs, existing files kept). Estimated cost about $${p.estUsd.toFixed(2)}, billed by each provider to your own account; stops at $${maxUsd.toFixed(2)}.`);
  if (p.estUsd > maxUsd)
    console.log(`The estimate is above the $${maxUsd.toFixed(2)} cap, so the run would stop partway. Add --max-usd ${Math.ceil(p.estUsd)} to collect every answer, or re-run later to continue.`);
  if (!argv.includes("--yes-spend")) {
    console.log("Nothing was sent. Re-run with --yes-spend once the user has agreed to the cost.");
    return 0;
  }

  let spent = 0;
  const failures = [];
  const byEngine = Object.groupBy ? Object.groupBy(p.jobs, (j) => j.engine) : p.jobs.reduce((m, j) => ((m[j.engine] ??= []).push(j), m), {});
  await Promise.all(
    Object.entries(byEngine).map(async ([engine, jobs]) => {
      const key = process.env[ENGINES[engine].env];
      for (const j of jobs) {
        if (spent + ENGINES[engine].estUsd > maxUsd) {
          console.log(`${engine}: stopped at the $${maxUsd.toFixed(2)} cap; re-run to continue.`);
          return;
        }
        spent += ENGINES[engine].estUsd;
        try {
          const { answer: a } = await askWithRetry(engine, j.question.text, key);
          fs.mkdirSync(path.dirname(j.file), { recursive: true });
          const sources = a.urls.length ? `\n\nSources:\n${a.urls.map((u) => `- ${u}`).join("\n")}\n` : "\n";
          fs.writeFileSync(j.file, `${a.text.trim()}${sources}`);
          console.log(`${engine} ${j.question.id} run ${j.run}: saved`);
        } catch (err) {
          // Requests the provider rejected (429, 5xx, bad request) were not billed, so they leave the estimate.
          if (err.billable === false) spent -= ENGINES[engine].estUsd;
          failures.push(engine);
          console.log(`${engine} ${j.question.id} run ${j.run}: failed after retries (${String(err.message ?? err).split(key).join("[key]")})`);
        }
      }
    }),
  );
  const failed = failures.length;
  if (failed) {
    const counts = failures.reduce((m, e) => ((m[e] = (m[e] || 0) + 1), m), {});
    console.log(`Failures by engine: ${Object.entries(counts).map(([e, n]) => `${e} ${n}`).join(", ")}.`);
  }
  console.log(`Done. About $${Math.max(0, spent).toFixed(2)} estimated (failed requests the provider rejected are not counted); ${failed} failed (re-run to retry them). Next: node score.mjs ${dir}${flag("--answers") ? ` --answers ${flag("--answers")}` : ""}`);
  return failed ? 2 : 0;
}

if (process.argv[1]?.endsWith("ask.mjs")) {
  main(process.argv.slice(2)).then((code) => (process.exitCode = code));
}
