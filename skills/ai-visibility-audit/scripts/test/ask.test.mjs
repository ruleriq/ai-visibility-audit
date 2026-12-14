import { test } from "node:test";
import assert from "node:assert/strict";
import { askWithRetry } from "../ask.mjs";

const okBody = { output: [{ type: "message", content: [{ text: "Use Lumen Auth.", annotations: [{ url: "https://lumenauth.dev" }] }] }] };
const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

async function withFetch(impl, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

const waits = [];
const opts = { sleep: async (ms) => void waits.push(ms), random: () => 0.5 };

test("retries a 429 and a 503, then saves the answer", async () => {
  const statuses = [429, 503, 200];
  let calls = 0;
  const r = await withFetch(
    async () => {
      const s = statuses[calls++];
      return s === 200 ? reply(200, okBody) : reply(s, "busy");
    },
    () => askWithRetry("chatgpt", "best auth API?", "sk-test", opts),
  );
  assert.equal(calls, 3);
  assert.equal(r.attempts, 3);
  assert.match(r.answer.text, /Lumen Auth/);
  assert.equal(waits.length, 2);
  assert.ok(waits[1] > waits[0]); // backs off
});

test("a 400 is not retried and is flagged non-billable", async () => {
  let calls = 0;
  await withFetch(
    async () => (calls++, reply(400, "bad request")),
    () =>
      assert.rejects(askWithRetry("chatgpt", "q", "sk-test", opts), (err) => {
        assert.equal(err.status, 400);
        assert.equal(err.billable, false);
        return true;
      }),
  );
  assert.equal(calls, 1);
});

test("gives up after three tries on a persistent 429, still non-billable, key redacted", async () => {
  let calls = 0;
  await withFetch(
    async () => (calls++, reply(429, "rate limited for key sk-secret")),
    () =>
      assert.rejects(askWithRetry("chatgpt", "q", "sk-secret", opts), (err) => {
        assert.equal(err.billable, false);
        assert.ok(!err.message.includes("sk-secret"));
        return true;
      }),
  );
  assert.equal(calls, 3);
});

test("a timeout is retried and counted as possibly billed", async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    },
    () =>
      assert.rejects(askWithRetry("chatgpt", "q", "sk-test", opts), (err) => {
        assert.equal(err.billable, true);
        return true;
      }),
  );
  assert.equal(calls, 3);
});
