import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { readSse, resolveEndpoint } from "../ruleriq-proxy.mjs";
import { main } from "../ruleriq-proxy.mjs";

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sseResponse = (messages) =>
  new Response(messages.map((message) => `event: message\ndata: ${JSON.stringify(message)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

function collect(stream) {
  let text = "";
  stream.on("data", (chunk) => {
    text += chunk.toString();
  });
  return () => text;
}

test("readSse keeps progress notifications and the final result", async () => {
  const response = sseResponse([
    { jsonrpc: "2.0", method: "notifications/progress", params: { progress: 50 } },
    { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "ok" }] } },
  ]);
  const messages = await readSse(response);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].method, "notifications/progress");
  assert.deepEqual(messages[1].result, { content: [{ type: "text", text: "ok" }] });
});

test("readSse ignores comments and keep-alives", async () => {
  const response = new Response(': keepalive\n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n', {
    headers: { "content-type": "text/event-stream" },
  });
  const messages = await readSse(response);
  assert.deepEqual(messages, [{ jsonrpc: "2.0", id: 1, result: {} }]);
});

test("endpoint defaults to the hosted MCP and refuses plain http off localhost", () => {
  assert.equal(resolveEndpoint({ argv: [], env: {} }), "https://ruleriq.com/mcp");
  assert.equal(resolveEndpoint({ argv: ["--url", "http://127.0.0.1:9/mcp"], env: {} }), "http://127.0.0.1:9/mcp");
  assert.throws(() => resolveEndpoint({ argv: ["--url", "http://ruleriq.com/api/mcp"], env: {} }), /https/);
});

test("main reads .env, sends keys as headers, and streams full-check progress", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-proxy-"));
  const secret = "sk-test-secret";
  fs.writeFileSync(path.join(dir, ".env"), `OPENAI_API_KEY=${secret}\n`);

  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const out = collect(stdout);
  const err = collect(stderr);
  const calls = [];

  const fetchImpl = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    if (calls.at(-1).body.method === "initialize") {
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } });
    }
    return sseResponse([
      { jsonrpc: "2.0", method: "notifications/progress", params: { progress: 50, total: 100 } },
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "done" }], structuredContent: { ok: true } } },
    ]);
  };

  const done = main(["--env-file", ".env"], {
    stdin,
    stdout,
    stderr,
    env: {},
    cwd: dir,
    home: dir,
    fetchImpl,
  });
  stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
  stdin.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "ruleriq_full_check", arguments: { domain: "example.com" } },
    })}\n`,
  );
  stdin.end();
  assert.equal(await done, 0);

  const messages = out()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(messages.length, 3);
  assert.ok(messages.some((message) => message.id === 1));
  assert.ok(messages.some((message) => message.method === "notifications/progress"));
  assert.deepEqual(messages.find((message) => message.id === 2).result.structuredContent, { ok: true });

  // The key goes out only with the full check, never with tools/list or any other call.
  assert.equal(calls[0].options.headers["X-OpenAI-Key"], undefined);
  assert.equal(calls[1].options.headers["X-OpenAI-Key"], secret);
  assert.match(calls[1].options.headers.accept, /text\/event-stream/);
  assert.equal(calls[1].body.params.name, "ruleriq_full_check");

  assert.doesNotMatch(out(), new RegExp(secret));
  assert.doesNotMatch(err(), new RegExp(secret));
  assert.match(err(), /OpenAI key from/);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("main still serves keyless tools without a .env", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-proxy-"));
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const out = collect(stdout);
  const err = collect(stderr);

  const done = main([], {
    stdin,
    stdout,
    stderr,
    env: {},
    cwd: dir,
    home: dir,
    fetchImpl: async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: { tools: [] } }),
  });
  stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
  stdin.end();
  assert.equal(await done, 0);
  assert.deepEqual(JSON.parse(out().trim()), { jsonrpc: "2.0", id: 1, result: { tools: [] } });
  assert.match(err(), /no provider keys/i);

  fs.rmSync(dir, { recursive: true, force: true });
});
