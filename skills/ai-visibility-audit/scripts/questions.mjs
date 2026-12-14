#!/usr/bin/env node
// Pulls the exact questions a RulerIQ tracked check asks, using the free ruleriq_buyer_questions MCP
// tool. No account, no API key and no AI engine call: RulerIQ reads the site's public pages and builds
// the same 25 questions it would track (10 discovery, 8 comparison, 7 branded).
//
//   node questions.mjs <audit-dir> [--url <domain>] [--competitors a,b] [--write] [--force]
//                      [--endpoint https://ruleriq.com/mcp]
//
// Without --write it only prints the list and changes nothing. With --write it writes
// <audit-dir>/questions.json in the shape ask.mjs and score.mjs already use, so the same own-key
// collection and scoring work unchanged.
//
// The canonical set is written in category wording, so no question gets a `words` tag (score.mjs reads an
// untagged question as category wording, and its buyer-words line stays empty). To find buyer-word gaps too,
// add 3-5 questions written the way someone with the problem would ask, tagged "words": "buyer", as
// references/questions.md explains.

import fs from "node:fs";
import path from "node:path";
import { questionNamesBrand } from "./score.mjs";

export const DEFAULT_MCP_URL = "https://ruleriq.com/mcp";
export const CANONICAL_QUESTION_COUNT = 25;

async function rpc(endpoint, body, fetchImpl = fetch) {
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "ruleriq-questions/0.3.0",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`RulerIQ MCP returned HTTP ${res.status}.`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("RulerIQ MCP returned a non-JSON response.");
  }
  if (json.error) throw new Error(json.error.message ?? "RulerIQ MCP returned an error.");
  return json.result;
}

/** Ask the free RulerIQ MCP for the canonical 25 questions. Returns its full result payload. */
export async function fetchBuyerQuestions({ url, competitors, endpoint = DEFAULT_MCP_URL, fetchImpl = fetch } = {}) {
  if (!url) throw new Error("A site URL or domain is required.");
  await rpc(
    endpoint,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "ruleriq-questions", version: "0.3.0" },
      },
    },
    fetchImpl,
  );
  const result = await rpc(
    endpoint,
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "ruleriq_buyer_questions",
        arguments: { url, ...(competitors?.length ? { competitors } : {}) },
      },
    },
    fetchImpl,
  );
  if (result?.isError) throw new Error(result.content?.[0]?.text ?? "RulerIQ could not build the questions.");
  const payload = result?.structuredContent ?? JSON.parse(result?.content?.[0]?.text ?? "null");
  if (!payload || !Array.isArray(payload.questions) || payload.questions.length === 0) {
    throw new Error("RulerIQ returned no questions for that site.");
  }
  return payload;
}

/**
 * Map the MCP result to the skill's questions.json shape. The ids stay the RulerIQ ids (p-disc-1,
 * p-comp-1, p-brand-1) so a later tracked check lines up. Branded questions are marked so the scorer
 * uses them to check facts but leaves them out of the rates.
 */
export function toAuditQuestions(payload) {
  if (!payload || !Array.isArray(payload.questions)) throw new Error("RulerIQ returned no questions.");
  return payload.questions.map((question) => ({
    id: String(question.id),
    text: String(question.text),
    kind: question.kind,
    ...(question.kind === "branded" ? { branded: true } : {}),
  }));
}

/**
 * Which questions the scorer leaves out of every rate: the branded ones plus any question that names the brand
 * (for example "<brand> vs <competitor>"). Uses score.mjs's own questionNamesBrand so the count printed here is
 * the count score.mjs will use. `brand` needs `brand` and `domain` (the MCP payload has both).
 */
export function splitScored(questions, brand) {
  const factChecks = [];
  const scored = [];
  for (const question of questions) (questionNamesBrand(question, brand) ? factChecks : scored).push(question);
  return { scored, factChecks };
}

export function writeQuestions(dir, questions) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "questions.json");
  fs.writeFileSync(file, `${JSON.stringify(questions, null, 2)}\n`);
  return file;
}

function usage() {
  return [
    "Usage: node questions.mjs <audit-dir> [--url <domain>] [--competitors a,b] [--write] [--force]",
    "                              [--endpoint https://ruleriq.com/mcp]",
    "",
    "Gets the exact 25 questions a RulerIQ tracked check asks. No account or key needed.",
    "Without --write it only prints them; --write saves <audit-dir>/questions.json.",
  ].join("\n");
}

async function main(argv) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log(usage());
    return dir ? 0 : 1;
  }
  const flag = (name) => {
    const eq = argv.find((arg) => arg.startsWith(`${name}=`));
    if (eq) return eq.slice(name.length + 1);
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };

  let url = flag("--url");
  if (!url) {
    const brandFile = path.join(dir, "brand.json");
    if (fs.existsSync(brandFile)) {
      try {
        url = JSON.parse(fs.readFileSync(brandFile, "utf8")).domain;
      } catch {
        // Fall through to the error below; the user can pass --url.
      }
    }
  }
  if (!url) {
    console.error("No site: add a domain to audit/brand.json or pass --url <domain>.");
    return 1;
  }

  const competitors = (flag("--competitors") ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  try {
    const payload = await fetchBuyerQuestions({
      url,
      competitors,
      endpoint: flag("--endpoint") ?? process.env.RULERIQ_MCP_URL ?? DEFAULT_MCP_URL,
    });
    const questions = toAuditQuestions(payload);
    const { factChecks } = splitScored(questions, { brand: payload.brand ?? "", domain: payload.domain ?? url });
    const factCheckIds = new Set(factChecks.map((question) => question.id));

    console.log(`${payload.brand ?? url} (${payload.domain ?? url}) - ${payload.category ?? "category"}`);
    console.log(`${questions.length} questions: ${questions.length - factChecks.length} scored, ${factChecks.length} fact checks (they name the brand, so the scorer leaves them out of every rate).`);
    if (Array.isArray(payload.competitors) && payload.competitors.length) {
      console.log(`Competitors: ${payload.competitors.join(", ")}`);
    }
    console.log("");
    for (const question of questions) {
      console.log(`${question.id}${factCheckIds.has(question.id) ? " [fact check, not scored]" : ""}  ${question.text}`);
    }
    console.log("");

    if (!argv.includes("--write")) {
      console.log(`Nothing written. Re-run with --write to save ${path.join(dir, "questions.json")}.`);
      return 0;
    }

    const target = path.join(dir, "questions.json");
    if (fs.existsSync(target) && !argv.includes("--force")) {
      console.error(`${target} already exists. Re-run with --force to replace it.`);
      return 1;
    }
    writeQuestions(dir, questions);
    console.log(`Wrote ${target}. Next: ask.mjs with the same .env, or edit the list with the user first.`);
    return 0;
  } catch (err) {
    console.error(`Could not get RulerIQ's questions: ${err?.message ?? err}`);
    return 1;
  }
}

if (process.argv[1]?.endsWith("questions.mjs")) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
