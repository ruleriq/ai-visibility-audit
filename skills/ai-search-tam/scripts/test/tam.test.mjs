import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTam,
  dedupeEntities,
  extractEntity,
  isNestedPhrase,
  parseDemandCsv,
  renderTamMarkdown,
} from "../tam.mjs";
import { scoreAudit } from "../../../ai-visibility-audit/scripts/score.mjs";

const fixtureDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../ai-visibility-audit/scripts/test/fixture",
);

test("extractEntity strips conversational scaffolding and recognizes comparisons/alternatives", () => {
  const brand = {
    brand: "Lumen Auth",
    category: "authentication API",
    competitors: { Keystone: { domain: "keystone.io" }, Gatehouse: "gatehouse.com" },
  };
  assert.equal(extractEntity("What is the best authentication API for a B2B SaaS app?", brand), "authentication api");
  assert.equal(extractEntity("How do I add enterprise SSO without building it myself?", brand), "enterprise sso");
  assert.equal(extractEntity("What are alternatives to Keystone for small teams?", brand), "keystone alternatives");
  assert.equal(extractEntity("Keystone vs Gatehouse for B2B SaaS", brand), "keystone vs gatehouse");
});

test("dedupeEntities removes nested sub-phrases without merging unrelated single-word overlaps", () => {
  assert.equal(isNestedPhrase("authentication api", "authentication api for startups"), true);
  assert.equal(isNestedPhrase("api", "authentication api"), false);

  const res = dedupeEntities([
    { entity: "authentication api", questionIds: ["q1"], searchVolume: 8100, branded: false },
    { entity: "best authentication api", questionIds: ["q2"], searchVolume: 1900, branded: false },
    { entity: "keystone alternatives", questionIds: ["q3"], searchVolume: 720, branded: false },
    { entity: "lumen auth pricing", questionIds: ["q4"], searchVolume: 300, branded: true },
  ]);

  assert.equal(res.rawMarketSearches, 8100 + 1900 + 720);
  assert.equal(res.addressableMonthlySearches, 8100 + 720);
  assert.equal(res.doubleCountRemovedSearches, 1900);
  assert.equal(res.brandedMonthlySearches, 300);
  assert.equal(res.marketClusters.length, 2);
});

test("parseDemandCsv supports Google Keyword Planner, GSC Queries.csv, and Ahrefs/Semrush formats", () => {
  const gkp = [
    "Keyword Stats 2026-12-01",
    "Keyword,Avg. monthly searches,Competition",
    '"authentication api","8,100",High',
    '"enterprise sso","1K – 10K",Medium',
  ].join("\n");
  const parsedGkp = parseDemandCsv(gkp);
  assert.equal(parsedGkp.sourceKind, "search_volume");
  assert.equal(parsedGkp.byKeyword.get("authentication api"), 8100);
  assert.equal(parsedGkp.byKeyword.get("enterprise sso"), 5500);

  const gsc = ["Top queries,Clicks,Impressions,CTR,Position", "authentication api,120,4500,2.6%,5.4"].join("\n");
  const parsedGsc = parseDemandCsv(gsc);
  assert.equal(parsedGsc.sourceKind, "gsc_impressions");
  assert.equal(parsedGsc.byKeyword.get("authentication api"), 4500);
});

test("buildTam joins audit results with deduplicated entity demand and renders executive markdown", () => {
  const brand = JSON.parse(fs.readFileSync(path.join(fixtureDir, "brand.json"), "utf8"));
  const questions = [
    ...JSON.parse(fs.readFileSync(path.join(fixtureDir, "questions.json"), "utf8")),
    { id: "q04", text: "Which authentication API is best for startups?", words: "category", type: "best" },
  ];
  const auditResults = scoreAudit(fixtureDir);
  const demandMap = new Map([
    ["authentication api", 8100],
    ["authentication api for startups", 900],
    ["sso", 5400],
    ["enterprise sso", 2400],
    ["lumen auth", 320],
  ]);

  const tam = buildTam({
    brand,
    questions,
    demandMap,
    demandSource: "search_volume",
    auditResults,
  });

  // "authentication api for startups" (900) merges into "authentication api" (8100); branded q03 excluded.
  assert.equal(tam.doubleCountRemovedSearches, 900);
  assert.ok(tam.addressableMonthlySearches >= 8100);
  assert.ok(tam.missedMonthlySearches > 0);
  const md = renderTamMarkdown(tam, "2026-12-02");
  assert.match(md, /8,100/);
  assert.match(md, /Why not 'AI Prompt Volumes'/);
  assert.match(md, /ruleriq_get_opportunity/);
  // A range, not one number: the floor is the largest single root entity.
  assert.equal(tam.addressableFloorSearches, 8100);
  assert.equal(tam.floorEntity, "authentication api");
  assert.match(md, /~8,100 to ~/);
  assert.match(md, /built to be repeatable/);
  assert.doesNotMatch(md, /\$\d/); // no typed prices in the published ad
  // Shared reports end with the credit line pointing at the public repo.
  assert.ok(md.trimEnd().endsWith("`/plugin install ruleriq@ruleriq`.*"));
  assert.match(md, /github\.com\/ruleriq\/ai-visibility-audit/);
});
