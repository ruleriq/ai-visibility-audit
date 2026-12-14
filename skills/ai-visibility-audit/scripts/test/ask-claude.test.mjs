import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { classifyOutput, planClaude } from "../ask-claude.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixture");
const script = path.join(here, "..", "ask-claude.mjs");
const questions = JSON.parse(fs.readFileSync(path.join(fixture, "questions.json"), "utf8"));

function copyFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-ask-test-"));
  fs.cpSync(fixture, dir, { recursive: true });
  return dir;
}

function freshAudit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-ask-e2e-"));
  fs.copyFileSync(path.join(fixture, "questions.json"), path.join(dir, "questions.json"));
  return dir;
}

// An executable stand-in for `claude -p`. It echoes the prompt it received so a test can prove the answer
// was saved under the right question, and can print the real limit message on the Nth call.
function fakeClaude(dir) {
  const file = path.join(dir, "fake-claude.mjs");
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
import fs from "node:fs";
const prompt = process.argv[3] ?? "";
let calls = 0;
if (process.env.FAKE_STATE) {
  try { calls = Number(fs.readFileSync(process.env.FAKE_STATE, "utf8")) || 0; } catch {}
}
calls += 1;
if (process.env.FAKE_STATE) fs.writeFileSync(process.env.FAKE_STATE, String(calls));
if (Number(process.env.FAKE_LIMIT_ON) === calls) {
  process.stdout.write("You've hit your 5-hour limit · resets 9:30pm (America/Chicago)\\n");
  process.exit(1);
}
const filler = "This is a complete answer with enough words to pass the answer length check. ".repeat(6);
process.stdout.write("Answer to: " + prompt + "\\n\\n" + filler + "\\n\\nSources:\\n- https://example.com/\\n");
`,
  );
  fs.chmodSync(file, 0o755);
  return file;
}

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 30_000,
  });
}

test("planClaude skips answers already saved", () => {
  const p = planClaude(copyFixture(), { runs: 3 });
  assert.equal(p.questions, 3);
  assert.equal(p.requestCount, 3);
  assert.deepEqual(
    p.jobs.map((j) => `${j.question.id}-r${j.run}`).sort(),
    ["q02-r3", "q03-r2", "q03-r3"],
  );
});

test("planClaude narrows the set with first and ids", () => {
  const dir = copyFixture();
  const first = planClaude(dir, { runs: 3, first: 2 });
  assert.equal(first.selected, 2);
  assert.deepEqual(first.jobs.map((j) => `${j.question.id}-r${j.run}`), ["q02-r3"]);

  const ids = planClaude(dir, { runs: 3, ids: ["q03"] });
  assert.equal(ids.selected, 1);
  assert.equal(ids.requestCount, 2);

  const unknown = planClaude(dir, { runs: 3, ids: ["q99"] });
  assert.deepEqual(unknown.unknownIds, ["q99"]);
  assert.equal(unknown.requestCount, 0);
});

test("classifyOutput tells limits and login failures from real answers", () => {
  const limit = "You've hit your 5-hour limit · resets 9:30pm (America/Chicago)";
  assert.equal(classifyOutput(1, "", limit), "limit");
  assert.equal(classifyOutput(0, limit, ""), "limit");
  assert.equal(classifyOutput(1, "Not logged in · Please run /login", ""), "auth");
  assert.equal(classifyOutput(0, "Sure.", ""), "error");
  assert.equal(classifyOutput(0, "x".repeat(250), ""), "ok");
  // A long, successful answer can be about authentication or rate limits without being a login failure.
  assert.equal(classifyOutput(0, `Authentication is a broad category. ${"x".repeat(250)}`, ""), "ok");
});

test("dry run prints the request count and writes nothing", () => {
  const dir = freshAudit();
  const r = runCli([dir, "--runs", "1", "--claude", fakeClaude(dir)]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 answers to collect/);
  assert.match(r.stdout, /About 3 requests/);
  assert.match(r.stdout, /40–80/);
  assert.match(r.stdout, /Nothing was sent/);
  assert.equal(fs.existsSync(path.join(dir, "answers")), false);
});

test("each answer is saved under the question that produced it", () => {
  const dir = freshAudit();
  const r = runCli([dir, "--runs", "1", "--ids", "q01,q02", "--claude", fakeClaude(dir), "--yes"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const a1 = fs.readFileSync(path.join(dir, "answers/claude/q01-r1.md"), "utf8");
  const a2 = fs.readFileSync(path.join(dir, "answers/claude/q02-r1.md"), "utf8");
  assert.ok(a1.includes(questions[0].text));
  assert.ok(!a1.includes(questions[1].text));
  assert.ok(a2.includes(questions[1].text));
  assert.ok(!a2.includes(questions[0].text));
  assert.ok(!fs.existsSync(path.join(dir, "answers/claude/q03-r1.md")));
  assert.deepEqual(
    fs.readdirSync(path.join(dir, "answers/claude")).filter((f) => f.endsWith(".tmp")),
    [],
  );
});

test("stops at the plan limit, then resumes without touching saved answers", () => {
  const dir = freshAudit();
  const fake = fakeClaude(dir);
  const state = path.join(dir, "state");
  const first = runCli([dir, "--runs", "1", "--claude", fake, "--yes"], {
    FAKE_STATE: state,
    FAKE_LIMIT_ON: "2",
  });
  assert.equal(first.status, 3, first.stdout + first.stderr);
  assert.match(first.stdout, /Re-run the same command later to continue/);
  assert.match(first.stdout, /Resets: 9:30pm \(America\/Chicago\)/);
  const saved = path.join(dir, "answers/claude/q01-r1.md");
  assert.ok(fs.existsSync(saved));
  assert.ok(!fs.existsSync(path.join(dir, "answers/claude/q02-r1.md")));
  assert.equal(
    fs.readdirSync(path.join(dir, "answers/claude")).filter((f) => f.endsWith(".tmp")).length,
    0,
  );
  const before = fs.readFileSync(saved, "utf8");

  const second = runCli([dir, "--runs", "1", "--claude", fake, "--yes"], { FAKE_STATE: state });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(fs.readFileSync(saved, "utf8"), before);
  assert.ok(fs.existsSync(path.join(dir, "answers/claude/q02-r1.md")));
  assert.ok(fs.existsSync(path.join(dir, "answers/claude/q03-r1.md")));
  assert.match(second.stdout, /2 saved/);
});

test("an unknown id fails before any request is made", () => {
  const dir = freshAudit();
  const r = runCli([dir, "--ids", "q99", "--claude", fakeClaude(dir), "--yes"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown question ids: q99/);
  assert.equal(fs.existsSync(path.join(dir, "answers")), false);
});

test("--first takes the questions closest to buying, not file order", () => {
  const dir = freshAudit();
  fs.writeFileSync(
    path.join(dir, "questions.json"),
    JSON.stringify([
      { id: "a", text: "What is a webhook?", kind: "discovery" },
      { id: "b", text: "How much does Lumen Auth cost?", kind: "branded", branded: true },
      { id: "c", text: "What are the best alternatives to Keystone?", kind: "comparison" },
      { id: "d", text: "Which auth API is cheapest?", kind: "discovery" },
    ]),
  );
  const p = planClaude(dir, { runs: 1, first: 2 });
  assert.deepEqual(p.ids, ["c", "d"]);
});

test("the child gets isolation flags after the prompt", async () => {
  const { ISOLATION_FLAGS } = await import("../ask-claude.mjs");
  assert.ok(ISOLATION_FLAGS.includes("--strict-mcp-config"));
  assert.ok(ISOLATION_FLAGS.includes("--setting-sources"));
});
