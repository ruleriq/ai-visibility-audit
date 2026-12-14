#!/usr/bin/env node
// Citation gap finder. Zero dependencies, Node 20.6+. No network, no AI model.
//
//   node gap.mjs <audit-dir> [--results results.json] [--sources sources.json] [--top 10] [--json] [--write]
//
// Reads <audit-dir>/results.json (written by the ai-visibility-audit's score.mjs; every answer carries the URLs it
// cited, whether it named the brand and which competitors it named) and, optionally, the output of the RulerIQ
// ruleriq_get_sources tool. Groups cited pages by page type, flags pages that sit under answers naming a competitor
// but never the brand, ranks them by citations across engines, and drafts text the USER can send. It sends nothing.
// Every draft opens with a line that says who the sender is, so none can pass as a neutral third party.

import fs from "node:fs";
import path from "node:path";

export const PAGE_TYPES = ["forum", "review_site", "video", "reference", "code_repo", "comparison", "listicle", "docs", "blog", "competitor_site", "other"];

const hostOf = (value) => {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
const sameSite = (host, domain) => !!domain && (host === domain || host.endsWith(`.${domain}`));

const FORUM = /(^|\.)(reddit\.com|quora\.com|stackoverflow\.com|stackexchange\.com|news\.ycombinator\.com|discourse\.|community\.|forum\.|forums\.)/;
const REVIEW = /(^|\.)(g2\.com|capterra\.com|trustradius\.com|trustpilot\.com|softwareadvice\.com|getapp\.com|gartner\.com|producthunt\.com|sourceforge\.net|alternativeto\.net)$/;
const VIDEO = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|loom\.com)$/;
const REFERENCE = /(^|\.)(wikipedia\.org|wikidata\.org|britannica\.com)$/;
const CODE = /(^|\.)(github\.com|gitlab\.com|npmjs\.com|pypi\.org)$/;

/** Classify a cited page. `competitorDomains` are the competitors' own sites from brand.json. */
export function pageType(url, competitorDomains = []) {
  const host = hostOf(url);
  let pathname = "";
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {}
  if (competitorDomains.some((d) => sameSite(host, d))) return "competitor_site";
  if (VIDEO.test(host)) return "video";
  if (REFERENCE.test(host)) return "reference";
  if (CODE.test(host)) return "code_repo";
  if (REVIEW.test(host)) return "review_site";
  if (FORUM.test(host)) return "forum";
  if (/(alternatives?|-vs-|\/vs\/|compare|comparison)/.test(pathname)) return "comparison";
  if (/(^|[\/-])(best|top)-?\d*/.test(pathname) || /\/(roundup|list|tools)\b/.test(pathname)) return "listicle";
  if (/^docs?\.|\/docs?\/|\/documentation|\/reference\b/.test(`${host}${pathname}`)) return "docs";
  if (/\/(blog|articles?|news|posts?|guides?)\b/.test(pathname)) return "blog";
  return "other";
}

const normUrl = (u) => String(u).replace(/#.*$/, "").replace(/^(https?:\/\/)www\./i, "$1").replace(/\/+$/, "");

/** One row per cited page from results.json answers. */
export function pagesFromResults(results, brand) {
  const own = hostOf(brand.domain);
  const compDomains = Object.values(brand.competitors || {}).map((c) => hostOf(typeof c === "string" ? c : c?.domain));
  const pages = new Map();
  for (const a of results.answers || []) {
    for (const raw of a.urls || []) {
      const url = normUrl(raw);
      const host = hostOf(url);
      if (!host || sameSite(host, own)) continue;
      const p = pages.get(url) || { url, domain: host, citations: 0, engines: new Set(), questions: new Set(), named: 0, competitors: {} };
      p.citations++;
      p.engines.add(a.engine);
      p.questions.add(a.questionId);
      if (a.named) p.named++;
      for (const c of a.competitors || []) p.competitors[c] = (p.competitors[c] || 0) + 1;
      pages.set(url, p);
    }
  }
  return [...pages.values()].map((p) => ({
    url: p.url,
    domain: p.domain,
    type: pageType(p.url, compDomains),
    citations: p.citations,
    engines: [...p.engines].sort(),
    questions: [...p.questions].sort(),
    namedBrandAnswers: p.named,
    competitors: Object.entries(p.competitors).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, answers: n })),
  }));
}

/** Rows from ruleriq_get_sources output. Accepts the raw result, { summary }, or { pages }. */
export function pagesFromSources(json, brand) {
  const summary = json?.summary ?? json?.structuredContent?.summary ?? json;
  const list = Array.isArray(summary) ? summary : summary?.pages;
  if (!Array.isArray(list)) throw new Error("No `pages` array found in the sources file. Pass the output of ruleriq_get_sources.");
  const own = hostOf(brand.domain);
  const compDomains = Object.values(brand.competitors || {}).map((c) => hostOf(typeof c === "string" ? c : c?.domain));
  return list
    .filter((p) => p && typeof p.url === "string" && !sameSite(hostOf(p.url), own))
    .map((p) => {
      const citations = Number(p.citations) || 0;
      const namedRate = Number(p.namedRate) || 0;
      return {
        url: normUrl(p.url),
        domain: hostOf(p.url),
        type: pageType(p.url, compDomains),
        citations,
        engines: Array.isArray(p.engines) ? [...p.engines].sort() : [],
        questions: [],
        namedBrandAnswers: namedRate > 0 ? Math.max(1, Math.round((namedRate / 100) * citations)) : 0,
        // get_sources reports rates; keep the rate as the count of answers it implies.
        competitors: (p.competitors || []).map((c) => ({ name: c.name, answers: Number(c.rate) > 0 ? Math.max(1, Math.round((Number(c.rate) / 100) * citations)) : 0 })),
        fromSources: true,
      };
    });
}

/** A gap is a page whose citing answers named a competitor and never the brand. */
export function isGap(page) {
  return page.namedBrandAnswers === 0 && page.competitors.some((c) => c.answers > 0);
}

/** Rank: engines that cite it first (agreement), then citations, then URL for a stable order. */
export function rankGaps(pages, { top = 10 } = {}) {
  return pages
    .filter(isGap)
    .sort((a, b) => b.engines.length - a.engines.length || b.citations - a.citations || a.url.localeCompare(b.url))
    .slice(0, top);
}

export function groupByType(pages) {
  const out = {};
  for (const p of pages) {
    const g = (out[p.type] ||= { type: p.type, pages: 0, citations: 0, gaps: 0 });
    g.pages++;
    g.citations += p.citations;
    if (isGap(p)) g.gaps++;
  }
  return Object.values(out).sort((a, b) => b.citations - a.citations || a.type.localeCompare(b.type));
}

export const DISCLOSURE_PLACEHOLDER = "[YOUR NAME]";
export function disclosureLine(brand) {
  return `Disclosure: I work for ${brand.brand} (${brand.domain || "our site"}), so I am not a neutral party.`;
}

const names = (page) => page.competitors.slice(0, 3).map((c) => c.name).join(", ");

/** Draft text for the user to review and send. Every draft starts with the disclosure line. */
export function draftFor(page, brand) {
  const d = disclosureLine(brand);
  const who = names(page) || "other tools";
  const fact = `[ONE VERIFIABLE FACT about ${brand.brand}: price, limit or feature, with the link to the page on ${brand.domain || "your site"} that states it]`;
  const common = { url: page.url, type: page.type, disclosure: d };
  switch (page.type) {
    case "forum":
      return {
        ...common,
        kind: "reply",
        note: "Only post if the community allows vendor replies. Read its rules first. If it does not, skip it or ask a moderator.",
        text: `${d}\n\nOn the question as asked: ${who} come up a lot, and for some setups they are a good fit. Where ${brand.brand} differs: ${fact}. Happy to answer follow-ups, and I will say so if another option suits you better.`,
      };
    case "reference":
      return {
        ...common,
        kind: "talk-page note",
        note: "Do not edit the article yourself if you have a conflict of interest. Post this on the article's talk page and let independent editors decide.",
        text: `${d}\n\nI would like to suggest an addition to the article, and I have not edited it myself. Suggested text: [NEUTRAL SENTENCE ABOUT ${brand.brand}]. Independent source: [LINK TO A THIRD-PARTY SOURCE]. Please add it only if the source meets the sourcing policy.`,
      };
    case "video":
      return {
        ...common,
        kind: "comment or email to the channel",
        note: "A short email to the creator is better than a comment. Offer a free account or an answer to a question, not payment, unless you disclose the deal in the video.",
        text: `${d}\n\nYour video comes up when people ask AI about ${who}. I thought you might want to see ${brand.brand}, which is in the same category: ${fact}. If it is useful for a future video or an update, I can answer questions. No obligation, and no need to reply.`,
      };
    case "review_site":
      return {
        ...common,
        kind: "listing request",
        note: "Claim or create the listing yourself on the site, with accurate details. Never post reviews yourself or ask staff to.",
        text: `${d}\n\nRequest: please add or update the listing for ${brand.brand} (${brand.domain || ""}). Category: ${brand.category || "[CATEGORY]"}. Accurate facts: ${fact}.`,
      };
    case "code_repo":
      return {
        ...common,
        kind: "issue or pull request",
        note: "Open a pull request that adds a link and a factual line only if the list's contribution rules allow it.",
        text: `${d}\n\nProposed addition: ${brand.brand} (${brand.domain || ""}), ${brand.category || "[CATEGORY]"}. ${fact}. I have read the contributing guide and will change the wording to match.`,
      };
    case "competitor_site":
      return {
        ...common,
        kind: "none",
        note: "A competitor's own page. Do not pitch it. Improve your own page for the same question instead.",
        text: "",
      };
    default:
      return {
        ...common,
        kind: "email to the author or editor",
        note: "Send from your own address, one email, no follow-up chain. Ask for consideration, not for a link.",
        text: `Subject: ${page.type === "listicle" || page.type === "comparison" ? "A tool for your list" : "A correction or addition"}\n\n${d}\n\nYour page (${page.url}) covers ${who}. I would like to suggest ${brand.brand} for your readers, where it fits: ${fact}. If something here is wrong or out of date, I would rather you tell me. I am happy to send a free account, a fact sheet or answers to questions. Thank you for reading.\n\n${DISCLOSURE_PLACEHOLDER}`,
      };
  }
}

export function buildReport({ brand, pages, top = 10 }) {
  const gaps = rankGaps(pages, { top });
  return {
    brand: brand.brand,
    pagesCited: pages.length,
    gapPages: pages.filter(isGap).length,
    byType: groupByType(pages),
    gaps: gaps.map((p) => ({ ...p, draft: draftFor(p, brand) })),
    notes: [
      "A page counts as a gap when every answer that cited it named a competitor and none named the brand. That is where the engines read, not proof the page caused the answer.",
      "Counts come from a small sample of answers. Treat the order as a guide.",
      "Nothing here has been sent. Review each draft, fill the brackets with real facts, and send it from your own account.",
    ],
  };
}

export function renderMarkdown(report) {
  const lines = [`# Citation gap: ${report.brand}`, "", `${report.pagesCited} outside pages were cited; ${report.gapPages} sit under answers that named a competitor and never ${report.brand}.`, "", "## Cited pages by type", "", "| Type | Pages | Citations | Gaps |", "|---|---|---|---|"];
  for (const g of report.byType) lines.push(`| ${g.type} | ${g.pages} | ${g.citations} | ${g.gaps} |`);
  lines.push("", "## Gap pages, ranked by engines then citations", "");
  if (!report.gaps.length) lines.push("None found. Either the brand is named wherever these pages are cited, or the sample is too small to show a gap.", "");
  report.gaps.forEach((g, i) => {
    lines.push(`### ${i + 1}. ${g.url}`, "", `Type: ${g.type}. Cited ${g.citations} time(s) by ${g.engines.join(", ") || "unknown engines"}. Competitors named: ${g.competitors.map((c) => c.name).join(", ") || "none"}.`, "");
    if (g.draft.text) lines.push(`How to approach (${g.draft.kind}): ${g.draft.note}`, "", "```text", g.draft.text, "```", "");
    else lines.push(g.draft.note, "");
  });
  lines.push("## Limits", "", ...report.notes.map((n) => `- ${n}`), "");
  return lines.join("\n");
}

function loadBrand(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    io.stderr.write("Usage: node gap.mjs <audit-dir> [--results results.json] [--sources sources.json] [--top 10] [--json] [--write]\n");
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  try {
    const brand = loadBrand(dir);
    const top = flag("--top") ? Number(flag("--top")) : 10;
    if (!Number.isInteger(top) || top < 1) throw new Error("--top must be a whole number of 1 or more.");
    let pages = [];
    const resultsFile = flag("--results") || path.join(dir, "results.json");
    if (fs.existsSync(resultsFile)) pages = pagesFromResults(JSON.parse(fs.readFileSync(resultsFile, "utf8")), brand);
    if (flag("--sources")) {
      const fromSources = pagesFromSources(JSON.parse(fs.readFileSync(flag("--sources"), "utf8")), brand);
      const seen = new Set(pages.map((p) => p.url));
      pages = pages.concat(fromSources.filter((p) => !seen.has(p.url)));
    }
    if (!pages.length) throw new Error(`No cited pages found. Run score.mjs on ${dir} first, or pass --sources.`);
    const report = buildReport({ brand, pages, top });
    const out = argv.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : renderMarkdown(report);
    if (argv.includes("--write")) {
      const file = path.join(dir, argv.includes("--json") ? "citation-gap.json" : "citation-gap.md");
      fs.writeFileSync(file, out);
      io.stdout.write(`Wrote ${file}\n`);
    } else io.stdout.write(out);
    return 0;
  } catch (err) {
    io.stderr.write(`${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("gap.mjs")) {
  process.exitCode = await main(process.argv.slice(2));
}
