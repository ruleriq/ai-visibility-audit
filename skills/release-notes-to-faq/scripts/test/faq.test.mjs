import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildFaq, classifyEntry, faqJsonLd, llmsLine, main, parseChangelog, trackQuestions } from "../faq.mjs";

const MD = `# Changelog

## [1.4.0] - 2026-11-30
### Added
- SAML single sign-on - works with Okta and Entra ID.
- feat(api): webhooks for user.created
### Fixed
- Fixed a crash on login

## 1.3.0 (2026-10-01)
- Removed the legacy v1 API
- Pricing: increased the free tier to 5,000 monthly active users
- Some note without a kind

## Unreleased notes
- Added ignored thing
`;

test("parses releases and classifies entries", () => {
  const r = parseChangelog(MD);
  assert.equal(r.length, 2);
  assert.equal(r[0].version, "1.4.0");
  assert.equal(r[0].date, "2026-11-30");
  assert.deepEqual(r[0].entries.map((e) => e.kind), ["added", "added", "fixed"]);
  assert.equal(r[0].entries[1].subject, "webhooks for user.created");
  assert.equal(r[1].entries.length, 1);
  assert.equal(r[1].entries[0].kind, "removed");
  assert.ok(!JSON.stringify(r).includes("ignored thing"));
});

test("entry without a kind is dropped", () => {
  assert.equal(classifyEntry("Some note without a kind"), null);
});

test("faq answers repeat the changelog and skip fixes by default", () => {
  const faq = buildFaq(parseChangelog(MD), { brand: "Lumen Auth" });
  assert.equal(faq[0].question, "Does Lumen Auth support SAML single sign-on?");
  assert.match(faq[0].answer, /^Yes\. Lumen Auth added this in version 1\.4\.0 \(2026-11-30\)/);
  assert.ok(!faq.some((f) => /crash/.test(f.answer)));
  assert.ok(faq.some((f) => f.question.startsWith("What happened to the legacy v1 API")));
  assert.equal(buildFaq(parseChangelog(MD), { brand: "L", includeFixes: true }).some((f) => /crash/.test(f.answer)), true);
  assert.equal(buildFaq(parseChangelog(MD), { brand: "L", max: 2 }).length, 2);
});

test("json-ld is valid and cannot close a script tag", () => {
  const ld = faqJsonLd([{ question: "Does X support </script>?", answer: "Yes <b>" }]);
  assert.ok(!ld.includes("</script>"));
  const parsed = JSON.parse(ld);
  assert.equal(parsed["@type"], "FAQPage");
  assert.equal(parsed.mainEntity[0].name, "Does X support </script>?");
});

test("llms line and tracked questions", () => {
  const releases = parseChangelog(MD);
  assert.equal(llmsLine({ brand: "Lumen Auth", url: "https://x.dev/changelog", latest: releases[0] }), "- [Lumen Auth changelog](https://x.dev/changelog): what changed in Lumen Auth, latest version 1.4.0 (2026-11-30)");
  assert.equal(llmsLine({ brand: "L" }), null);
  const q = trackQuestions(releases, { brand: "Lumen Auth", category: "authentication APIs" });
  assert.equal(q.length, 3);
  assert.match(q[0], /Which authentication APIs support SAML/);
  assert.match(q[2], /Does Lumen Auth support/);
});

test("main end to end and clear errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "faq-"));
  const f = path.join(dir, "CHANGELOG.md");
  fs.writeFileSync(f, MD);
  let out = "";
  assert.equal(main([f, "--brand", "Lumen Auth", "--url", "https://x.dev/changelog"], { stdout: { write: (c) => (out += c) }, stderr: { write() {} } }), 0);
  assert.match(out, /FAQPage/);
  assert.match(out, /Three questions to track/);
  fs.writeFileSync(f, "nothing here");
  let err = "";
  assert.equal(main([f, "--brand", "L"], { stdout: { write() {} }, stderr: { write: (c) => (err += c) } }), 1);
  assert.match(err, /No releases found/);
});
