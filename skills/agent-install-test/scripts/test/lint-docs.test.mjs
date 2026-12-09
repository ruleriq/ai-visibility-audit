import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkDoc, main } from "../lint-docs.mjs";

const rules = (findings) => findings.map((f) => f.rule);

test("flags image-only steps, screenshots, pipe-to-shell and missing verify step", () => {
  const doc = ["# Setup", "1. ![](step1.png)", "2. Run:", "```", "curl -sL https://x.sh | sh", "```", "See the screenshot below.", "Set your API key."].join("\n");
  const r = rules(checkDoc("a.md", doc));
  for (const rule of ["image-only-step", "pipe-to-shell", "code-no-language", "points-at-image", "no-verify-step", "key-source-missing", "mostly-screenshots"]) {
    assert.ok(r.includes(rule), `missing ${rule}`);
  }
});

test("a clean quickstart has no high or medium findings", () => {
  const doc = ["# Quickstart", "Requires Node 22.", "Get your API key from the dashboard.", "1. Install:", "```bash", "npm install acme@2.1.0", "```", "2. Run `acme init`. You should see `ready`."].join("\n");
  const bad = checkDoc("a.md", doc).filter((f) => f.severity !== "low");
  assert.deepEqual(bad, []);
});

test("an empty script-only HTML shell is high severity", () => {
  const html = `<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>`;
  assert.ok(checkDoc("a.html", html).some((f) => f.rule === "js-only" && f.severity === "high"));
});

test("old runtimes and latest tags are flagged; unclosed fence too", () => {
  const r = rules(checkDoc("a.md", "Use Node 14.\nnpm i acme@latest\n```js\nx"));
  assert.ok(r.includes("old-runtime") && r.includes("unpinned-version") && r.includes("unclosed-fence"));
});

test("CLI reads a folder and rejects bad input", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-"));
  fs.writeFileSync(path.join(dir, "a.md"), "1. ![](x.png)");
  assert.match(main([dir]), /image-only-step/);
  assert.equal(JSON.parse(main([dir, "--json"])).files, 1);
  assert.throws(() => main([]), /at least one/);
  assert.throws(() => main(["--wat"]), /Unknown option/);
});
