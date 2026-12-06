import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { envFileCandidates, findEnvFile, parseEnv, providerHeaders } from "../env.mjs";

test("parses the .env syntax people actually write", () => {
  const env = parseEnv(`
# a comment
export OPENAI_API_KEY="sk-test"
ANTHROPIC_API_KEY='sk-ant'
PERPLEXITY_API_KEY=pplx # inline comment
GEMINI_API_KEY="line\\nbreak"
EMPTY=
not a variable
  `);
  assert.equal(env.OPENAI_API_KEY, "sk-test");
  assert.equal(env.ANTHROPIC_API_KEY, "sk-ant");
  assert.equal(env.PERPLEXITY_API_KEY, "pplx");
  assert.equal(env.GEMINI_API_KEY, "line\nbreak");
  assert.equal(env.EMPTY, "");
  assert.equal("not a variable" in env, false);
});

test("maps keys to the headers the hosted MCP already accepts", () => {
  const { headers, found } = providerHeaders(
    { OPENAI_API_KEY: "from-shell" },
    {
      OPENAI_API_KEY: "from-file",
      RULERIQ_OPENAI_KEY: "dedicated",
      GEMINI_API_KEY: "gemini-file",
      OPENROUTER_API_KEY: "openrouter-file",
    },
  );
  assert.deepEqual(headers, {
    "X-OpenAI-Key": "dedicated",
    "X-Gemini-Key": "gemini-file",
    "X-OpenRouter-Key": "openrouter-file",
  });
  assert.deepEqual(found, ["OpenAI", "Gemini", "OpenRouter"]);
});

test("a shell export wins when there is no dedicated name", () => {
  const { headers } = providerHeaders({ ANTHROPIC_API_KEY: "shell" }, { ANTHROPIC_API_KEY: "file" });
  assert.deepEqual(headers, { "X-Anthropic-Key": "shell" });
});

test("looks in the project, Claude project, and home locations in order", () => {
  assert.deepEqual(
    envFileCandidates({ env: { CLAUDE_PROJECT_DIR: "/project" }, cwd: "/work", home: "/home/u" }),
    ["/project/.env", "/work/.env", "/home/u/.ruleriq/.env", "/home/u/.config/ruleriq/.env"],
  );
  assert.deepEqual(
    envFileCandidates({ env: { RULERIQ_ENV_FILE: "keys.env" }, cwd: "/work", home: "/home/u" })[0],
    "/work/keys.env",
  );
});

test("findEnvFile returns the first file that exists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-env-"));
  try {
    fs.writeFileSync(path.join(dir, ".env"), "OPENAI_API_KEY=x\n");
    assert.equal(findEnvFile({ env: {}, cwd: dir, home: path.join(dir, "missing") }), path.join(dir, ".env"));
    assert.equal(findEnvFile({ env: {}, cwd: path.join(dir, "missing"), home: path.join(dir, "missing") }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
