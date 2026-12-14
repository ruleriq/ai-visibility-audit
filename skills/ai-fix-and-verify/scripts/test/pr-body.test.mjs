import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compareReadability, main, readResult, renderPrBody, rerunAdvice } from "../pr-body.mjs";

const check = (id, passed, points, max = 20, fix) => ({ id, label: id.toUpperCase(), passed, points, max, detail: "", fix });
const before = { score: 40, checks: [check("crawlers", false, 0, 30, "Allow OAI-SearchBot"), check("ssr", true, 20), check("llms", false, 0, 10, "Add llms.txt")] };
const after = { score: 70, checks: [check("crawlers", true, 30, 30), check("ssr", true, 20), check("llms", false, 0, 10, "Add llms.txt")] };

test("compares per check", () => {
  const cmp = compareReadability(before, after);
  assert.equal(cmp.delta, 30);
  assert.deepEqual(cmp.fixed, ["crawlers"]);
  assert.deepEqual(cmp.stillFailing, ["llms"]);
  assert.deepEqual(cmp.regressed, []);
});

test("a regression blocks the rerun advice", () => {
  const cmp = compareReadability(after, before);
  assert.deepEqual(cmp.regressed, ["crawlers"]);
  assert.match(rerunAdvice(cmp), /Do not rerun/);
});

test("no improvement says a rerun would show the same site", () => {
  assert.match(rerunAdvice(compareReadability(before, before)), /same site/);
});

test("PR body states what the score does not show and the rerun rule", () => {
  const body = renderPrBody({ cmp: compareReadability(before, after), fixes: ["Allow OAI-SearchBot in robots.txt"], url: "https://example.com" });
  assert.match(body, /1\. Allow OAI-SearchBot/);
  assert.match(body, /40 before, 70 after \(\+30 of 100\)/);
  assert.match(body, /not how often ChatGPT/);
  assert.match(body, /same questions, the same engines/);
  assert.match(body, /Add llms\.txt/);
  assert.ok(!body.includes("—"));
});

test("rejects a file that is not a readability result", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fv-")), "x.json");
  fs.writeFileSync(f, "{}");
  assert.throws(() => readResult(f), /not a ruleriq-readability/);
});

test("main end to end", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-"));
  fs.writeFileSync(path.join(dir, "b.json"), JSON.stringify(before));
  fs.writeFileSync(path.join(dir, "a.json"), JSON.stringify(after));
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify({ brand: "Acme", overall: { named: 4, answers: 30, rate: 4 / 30, low: 0.06, high: 0.25 } }));
  let out = "";
  const code = main(["--before", path.join(dir, "b.json"), "--after", path.join(dir, "a.json"), "--audit-dir", dir, "--fix", "one"], { stdout: { write: (c) => (out += c) }, stderr: { write() {} } });
  assert.equal(code, 0);
  assert.match(out, /named in 4 of 30/);
  assert.equal(main([], { stdout: { write() {} }, stderr: { write() {} } }), 1);
});
