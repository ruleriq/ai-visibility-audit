#!/usr/bin/env node
// Local stdio MCP bridge for RulerIQ.
//
// The hosted RulerIQ MCP is a remote Streamable HTTP server, so it can never read a key file on the
// user's computer. This bridge runs locally, reads the user's .env, and forwards each JSON-RPC call
// to https://ruleriq.com/mcp. The provider keys go along as the existing X-*-Key headers on ruleriq_full_check calls only. Nothing is
// stored, cached or printed; the key values exist only in this process and in the request header.
//
//   node mcp/ruleriq-proxy.mjs [--env-file .env] [--url https://ruleriq.com/mcp]
//
// Lookup order for .env: --env-file, RULERIQ_ENV_FILE, CLAUDE_PROJECT_DIR/.env, ./.env,
// ~/.ruleriq/.env, ~/.config/ruleriq/.env. Without keys every keyless RulerIQ tool still works.
//
// It also gives MCP clients that cannot expand environment variables (Claude Desktop, claude.ai's
// local connectors) a way to use own keys: point their stdio server config at this script and a .env.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { findEnvFile, providerHeaders, readEnvFile } from "./env.mjs";

export const DEFAULT_ENDPOINT = "https://ruleriq.com/mcp";
export const PROXY_VERSION = "0.3.0";
export const FULL_CHECK_TOOL = "ruleriq_full_check";

const SHORT_TIMEOUT_MS = 2 * 60_000;
const FULL_CHECK_TIMEOUT_MS = 15 * 60_000;

function parseFlag(argv, name) {
  const eq = argv.find((arg) => arg.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

/** Endpoint comes only from --url or the process environment, never from a project .env file. */
export function resolveEndpoint({ argv = [], env = process.env } = {}) {
  const raw = parseFlag(argv, "--url") ?? env.RULERIQ_MCP_URL ?? DEFAULT_ENDPOINT;
  const url = new URL(raw);
  const localHttp = url.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !localHttp) {
    throw new Error("The MCP endpoint must use https (http is allowed only for localhost tests).");
  }
  return url.toString();
}

export function usage() {
  return [
    "RulerIQ local MCP bridge",
    "",
    "  node mcp/ruleriq-proxy.mjs [--env-file .env] [--url https://ruleriq.com/mcp]",
    "",
    "Reads provider keys from .env and forwards MCP calls to RulerIQ with X-OpenAI-Key,",
    "X-Anthropic-Key, X-Gemini-Key, X-Perplexity-Key and X-OpenRouter-Key headers.",
    "Without keys, the keyless RulerIQ tools still work.",
    "",
  ].join("\n");
}

function rpcError(message, text) {
  return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32603, message: text } };
}

/**
 * Read a Streamable HTTP SSE response and return every JSON-RPC message in it. The full check uses
 * this path so its progress notifications reach the client and the connection stays alive for minutes.
 */
export async function readSse(response) {
  const messages = [];
  if (!response.body) return messages;
  const decoder = new TextDecoder();
  let buffer = "";

  const take = (block) => {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) return;
    try {
      messages.push(JSON.parse(data));
    } catch {
      // A malformed data line is not a reason to kill a running check; keep reading.
    }
  };

  for await (const chunk of response.body) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
    let index;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      take(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) take(buffer);
  return messages;
}

/**
 * Forward one JSON-RPC message to the hosted server. Returns the messages to write to stdout.
 * A notification (no id) is forwarded for its side effect and returns nothing.
 */
export async function bridgeMessage(message, { endpoint, headers = {}, fetchImpl = fetch } = {}) {
  const isFullCheck = message?.method === "tools/call" && message?.params?.name === FULL_CHECK_TOOL;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), isFullCheck ? FULL_CHECK_TIMEOUT_MS : SHORT_TIMEOUT_MS);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: isFullCheck ? "text/event-stream, application/json" : "application/json",
        "user-agent": `ruleriq-mcp-bridge/${PROXY_VERSION}`,
        // Provider keys leave this machine only on the one tool that needs them. Every other call
        // (tools/list, the keyless tools, signed-in tools) goes without them.
        ...(isFullCheck ? headers : {}),
      },
      body: JSON.stringify(message),
      signal: controller.signal,
    });
  } catch (err) {
    const text =
      err?.name === "AbortError"
        ? "RulerIQ MCP timed out before answering."
        : `Could not reach RulerIQ MCP (${err?.message ?? err}).`;
    return [rpcError(message, text)];
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 202 || response.status === 204) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  if (message?.id === undefined || message?.id === null) {
    await response.body?.cancel().catch(() => {});
    return [];
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const messages = await readSse(response);
    return messages.length ? messages : [rpcError(message, "RulerIQ MCP returned an empty stream.")];
  }

  const text = await response.text();
  if (!text.trim()) return [rpcError(message, `RulerIQ MCP returned HTTP ${response.status}.`)];
  try {
    return [JSON.parse(text)];
  } catch {
    return [rpcError(message, `RulerIQ MCP returned HTTP ${response.status}.`)];
  }
}

function write(stream, message) {
  try {
    stream.write(`${JSON.stringify(message)}\n`);
  } catch {
    // The client went away; the process will end when stdin closes.
  }
}

async function handleOne(message, { endpoint, headers, stdout, fetchImpl }) {
  // ping is local, so a health check never spends a network round trip.
  if (message?.method === "ping") {
    write(stdout, { jsonrpc: "2.0", id: message.id ?? null, result: {} });
    return;
  }
  if (Array.isArray(message)) {
    write(stdout, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported." } });
    return;
  }
  if (!message || typeof message !== "object" || typeof message.method !== "string") {
    write(stdout, { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid Request" } });
    return;
  }
  const responses = await bridgeMessage(message, { endpoint, headers, fetchImpl });
  for (const response of responses) write(stdout, response);
}

export async function main(
  argv = process.argv.slice(2),
  {
    stdin = process.stdin,
    stdout = process.stdout,
    stderr = process.stderr,
    env = process.env,
    cwd = process.cwd(),
    home = os.homedir(),
    fetchImpl = fetch,
  } = {},
) {
  if (argv.includes("--help") || argv.includes("-h")) {
    stdout.write(usage());
    return 0;
  }

  const explicit = parseFlag(argv, "--env-file");
  let file = explicit ? path.resolve(cwd, explicit) : findEnvFile({ env, cwd, home });
  if (explicit && !fs.existsSync(file)) {
    stderr.write(`RulerIQ MCP: ${file} does not exist.\n`);
    return 1;
  }

  let fileEnv = {};
  if (file) {
    try {
      fileEnv = readEnvFile(file);
    } catch (err) {
      stderr.write(`RulerIQ MCP: could not read ${file}: ${err.message}\n`);
      if (explicit) return 1;
      file = null;
    }
  }

  let endpoint;
  try {
    endpoint = resolveEndpoint({ argv, env });
  } catch (err) {
    stderr.write(`RulerIQ MCP: ${err.message}\n`);
    return 1;
  }

  const { headers, found } = providerHeaders(env, fileEnv);
  if (found.length) {
    stderr.write(
      `RulerIQ MCP: ${found.join(", ")} key${found.length === 1 ? "" : "s"} from ${file ?? "the environment"}. ` +
        `Keys stay in memory and are sent only to ${new URL(endpoint).host}.\n`,
    );
    if (endpoint !== DEFAULT_ENDPOINT) {
      stderr.write(`RulerIQ MCP: sending those keys to the overridden endpoint ${endpoint}.\n`);
    }
  } else {
    const looked = explicit
      ? file
      : findEnvFile({ env, cwd, home }) === null
        ? "no .env in the project, ~/.ruleriq/.env or ~/.config/ruleriq/.env"
        : file;
    stderr.write(
      `RulerIQ MCP: no provider keys (${looked}). Keyless tools work; add keys to .env for ruleriq_full_check.\n`,
    );
  }

  const rl = readline.createInterface({ input: stdin, crlfDelay: Infinity });
  const inflight = new Set();

  rl.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      write(stdout, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const task = handleOne(message, { endpoint, headers, stdout, fetchImpl })
      .catch(() => {
        write(stdout, rpcError(message, "RulerIQ MCP bridge error."));
      })
      .finally(() => inflight.delete(task));
    inflight.add(task);
  });

  await new Promise((resolve) => rl.once("close", resolve));
  await Promise.allSettled([...inflight]);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`RulerIQ MCP: ${err?.message ?? err}\n`);
      process.exitCode = 1;
    });
}
