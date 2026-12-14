import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildReport, draftFor, isGap, main, pageType, pagesFromResults, pagesFromSources, rankGaps, renderMarkdown } from "../gap.mjs";

const brand = { brand: "Lumen Auth", domain: "lumenauth.dev", category: "authentication API", competitors: { Keystone: "keystone.io", Gatehouse: { domain: "gatehouse.com" } } };
const results = {
  answers: [
    { questionId: "q1", engine: "chatgpt", named: false, competitors: ["Keystone"], urls: ["https://www.reddit.com/r/saas/comments/1/", "https://blog.example.com/best-auth-apis-2026"] },
    { questionId: "q1", engine: "claude", named: false, competitors: ["Keystone", "Gatehouse"], urls: ["https://reddit.com/r/saas/comments/1", "https://lumenauth.dev/pricing"] },
    { questionId: "q2", engine: "gemini", named: true, competitors: ["Keystone"], urls: ["https://g2.com/categories/auth", "https://blog.example.com/best-auth-apis-2026"] },
    { questionId: "q3", engine: "claude", named: false, competitors: [], urls: ["https://en.wikipedia.org/wiki/SAML"] },
  ],
};

test("page types", () => {
  assert.equal(pageType("https://www.reddit.com/r/x"), "forum");
  assert.equal(pageType("https://g2.com/products/x"), "review_site");
  assert.equal(pageType("https://youtube.com/watch?v=1"), "video");
  assert.equal(pageType("https://keystone.io/pricing", ["keystone.io"]), "competitor_site");
  assert.equal(pageType("https://x.com/blog/best-auth-tools"), "listicle");
  assert.equal(pageType("https://x.com/keystone-alternatives"), "comparison");
  assert.equal(pageType("https://docs.x.com/start"), "docs");
  assert.equal(pageType("https://x.com/blog/hello"), "blog");
});

test("own site is excluded and www/trailing slash urls merge", () => {
  const pages = pagesFromResults(results, brand);
  assert.ok(!pages.some((p) => p.domain.includes("lumenauth")));
  const reddit = pages.find((p) => p.url.includes("reddit.com"));
  assert.equal(reddit.citations, 2);
});

test("gap = competitor named, brand never named; ranked by engines then citations", () => {
  const pages = pagesFromResults(results, brand);
  const gaps = rankGaps(pages);
  assert.deepEqual(gaps.map((g) => g.url.includes("reddit")), [true]);
  assert.ok(!gaps.some((g) => g.url.includes("best-auth")), "the blog was cited in an answer that named the brand");
  assert.ok(!gaps.some((g) => g.url.includes("wikipedia")), "no competitor named there");
  assert.equal(isGap(pages.find((p) => p.url.includes("g2.com"))), false);
});

test("every draft discloses affiliation", () => {
  const types = ["forum", "reference", "video", "review_site", "code_repo", "blog", "listicle"];
  for (const type of types) {
    const d = draftFor({ url: "https://x.com/a", type, competitors: [{ name: "Keystone", answers: 1 }] }, brand);
    assert.match(d.text, /I work for Lumen Auth/, type);
    assert.match(d.disclosure, /not a neutral party/);
    assert.ok(!/\bsent\b/i.test(d.note) || /never|not/i.test(d.note));
  }
  assert.equal(draftFor({ url: "https://keystone.io/p", type: "competitor_site", competitors: [] }, brand).text, "");
});

test("sources input from ruleriq_get_sources", () => {
  const sources = { summary: { pages: [
    { url: "https://reddit.com/r/a", citations: 4, engines: ["chatgpt", "claude"], namedRate: 0, competitors: [{ name: "Keystone", rate: 50 }] },
    { url: "https://lumenauth.dev/docs", citations: 3, engines: ["claude"], namedRate: 100, competitors: [] },
  ] } };
  const pages = pagesFromSources(sources, brand);
  assert.equal(pages.length, 1);
  assert.equal(isGap(pages[0]), true);
  assert.throws(() => pagesFromSources({ nothing: 1 }, brand), /No `pages` array/);
});

test("markdown report carries limits and the draft", () => {
  const md = renderMarkdown(buildReport({ brand, pages: pagesFromResults(results, brand) }));
  assert.match(md, /Nothing here has been sent/);
  assert.match(md, /I work for Lumen Auth/);
  assert.match(md, /\| forum \|/);
});

test("main reads an audit folder and fails clearly without results", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gap-"));
  fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify(brand));
  let err = "";
  assert.equal(await main([dir], { stdout: { write() {} }, stderr: { write: (c) => (err += c) } }), 1);
  assert.match(err, /No cited pages/);
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(results));
  let out = "";
  assert.equal(await main([dir, "--json"], { stdout: { write: (c) => (out += c) }, stderr: { write() {} } }), 0);
  assert.equal(JSON.parse(out).gapPages, 1);
});

test("a small named rate from sources does not round to zero and hide behind a false gap", () => {
  const pages = pagesFromSources({ pages: [{ url: "https://blog.example.com/x", citations: 2, namedRate: 20, engines: ["claude"], competitors: [{ name: "Keystone", rate: 100 }] }] }, brand);
  assert.equal(isGap(pages[0]), false);
});
