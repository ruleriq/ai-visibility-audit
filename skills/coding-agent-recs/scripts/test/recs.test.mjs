import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classifyOutput, loadPrompts, main, mentions, planJobs, promptsForTask, renderReport, scoreSaved } from "../recs.mjs";

const io = () => {
  const o = { out: "", err: "" };
  return { o, io: { stdout: { write: (c) => (o.out += c) }, stderr: { write: (c) => (o.err += c) } } };
};

test("mentions needs a whole word; plain words keep their capital", () => {
  assert.equal(mentions("Use Lumen Auth for SSO.", "Lumen Auth"), true);
  assert.equal(mentions("use lumen auth", "Lumen Auth"), true);
  assert.equal(mentions("a linear process", "Linear"), false);
  assert.equal(mentions("Try Linear.", "Linear"), true);
  assert.equal(mentions("Keystones are stones", "Keystone"), false);
});

test("three phrasings per task and prompt files", () => {
  const p = promptsForTask("add SSO to a Node app.");
  assert.equal(p.length, 3);
  assert.ok(p.every((x) => x.text.includes("add SSO to a Node app")));
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "recs-")), "p.json");
  fs.writeFileSync(f, JSON.stringify(["one", { id: "x", text: "two" }]));
  assert.deepEqual(loadPrompts(f), [{ id: "p1", text: "one" }, { id: "x", text: "two" }]);
  fs.writeFileSync(f, "[]");
  assert.throws(() => loadPrompts(f), /non-empty/);
});

test("planJobs keeps existing answers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recs-"));
  fs.mkdirSync(path.join(dir, "agent"));
  fs.writeFileSync(path.join(dir, "agent", "p1-r1.md"), "x");
  const jobs = planJobs({ prompts: [{ id: "p1", text: "a" }], runs: 2, outDir: dir, agent: "agent" });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].run, 2);
});

test("classifies output", () => {
  assert.equal(classifyOutput(0, "Use Lumen Auth, it is a good fit."), "ok");
  assert.equal(classifyOutput(1, "", "Please run /login"), "auth");
  assert.equal(classifyOutput(1, "You hit your usage limit"), "limit");
  assert.equal(classifyOutput(0, ""), "error");
});

test("scores saved answers with a range, never as a Score", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recs-"));
  fs.mkdirSync(path.join(dir, "claude"));
  const answers = ["Use Lumen Auth.", "Use Keystone.", "Use Keystone or Lumen Auth.", "Try Gatehouse."];
  answers.forEach((t, i) => fs.writeFileSync(path.join(dir, "claude", `p${(i % 2) + 1}-r${Math.floor(i / 2) + 1}.md`), t));
  const { summary } = scoreSaved({ outDir: dir, brandNames: ["Lumen Auth"], competitors: ["Keystone", "Gatehouse"] });
  assert.equal(summary.share.named, 2);
  assert.equal(summary.share.answers, 4);
  assert.ok(summary.share.low <= 0.5 && summary.share.high >= 0.5);
  assert.equal(summary.perCompetitor.Keystone, 2);
  const report = renderReport({ brand: "Lumen Auth", summary, agentLabel: "Agent" });
  assert.match(report, /not part of any RulerIQ Score/);
  assert.match(report, /at 90%/);
});

test("without --yes it sends nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recs-"));
  const { o, io: i } = io();
  const code = await main(["--brand", "Lumen Auth", "--task", "add SSO", "--out", dir, "--runs", "2"], i);
  assert.equal(code, 0);
  assert.match(o.out, /6 requests/);
  assert.match(o.out, /Nothing was sent/);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("runs a custom agent in an empty folder and scores the result", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recs-"));
  const fake = path.join(dir, "fake-agent.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs";
const files = fs.readdirSync(process.cwd());
console.log(files.length === 0 ? "In a clean folder I would pick Lumen Auth, or Keystone if you need X." : "DIRTY");`);
  const out = path.join(dir, "out");
  const { o, io: i } = io();
  const code = await main(["--brand", "Lumen Auth", "--task", "add SSO", "--competitors", "Keystone", "--runs", "1", "--cmd", `${process.execPath} ${fake}`, "--out", out, "--yes"], i);
  assert.equal(code, 0, o.err + o.out);
  assert.match(o.out, /named Lumen Auth in 3 of 3/);
  assert.ok(!o.out.includes("DIRTY"));
  const again = io();
  assert.equal(await main(["--brand", "Lumen Auth", "--task", "add SSO", "--runs", "1", "--cmd", `${process.execPath} ${fake}`, "--out", out, "--yes"], again.io), 0);
  assert.match(again.o.out, /already saved/);
});

test("rejects bad input", async () => {
  const { o, io: i } = io();
  assert.equal(await main(["--brand", "X", "--runs", "0", "--task", "t"], i), 1);
  assert.equal(await main(["--brand", "X"], io().io), 1);
  assert.match(o.err, /--runs/);
});
