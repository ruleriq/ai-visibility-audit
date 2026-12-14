#!/usr/bin/env node
// The RulerIQ Score for ONE check, from an audit folder. Zero dependencies, Node 20.6+.
//
//   node score-full.mjs <audit-dir> [--answers <dir>] [--out <file>] [--json]
//
// The same method as the hosted Score (https://ruleriq.com/methodology):
//
//   Score = 0.40 Mention + 0.30 Citation Authority + 0.20 Price Accuracy + 0.10 Agent Readiness
//
// - Mention: on questions that are not branded and do not name the brand, each answer scores by where the brand is
//   first named among the tracked brands (1st 1.0, 2nd 0.7, 3rd 0.5, lower 0.2, absent 0). Averaged over the runs of
//   each question x engine, then over those cells. Name matching is score.mjs's (ordinary-word brand names must read
//   as a name), the same rules as the hosted matcher.
// - Citation Authority: of the pages cited on those same questions, the share (weighted by how often each page is
//   cited) that were cited in an answer naming the brand.
// - Price Accuracy: every answer to a branded question is compared with the prices on the brand's own pages. Only
//   answers that state a price count (right 1, wrong 0); if none do, 50. A free-plan claim counts too when the site
//   states a free plan.
// - Agent Readiness: the 0..100 score from `npx -y ruleriq-readability <url> --json` (audit/site.json).
//
// The margin of error is the hosted two-level bootstrap: resample question x engine cells, then runs within each cell
// (2000 draws, 90% level, seed 42), so the same answers always give the same margin.
//
// A part that cannot be measured (no prices on the site to check against, no readability result, no scored question,
// no cited page) is reported as "not available" and the result says the Score covers fewer parts. A partial number
// is never labelled the Score; it is shown only as the measured parts with their weights rescaled.

import fs from "node:fs";
import path from "node:path";
import { brandOpts, firstMentionIndex, questionNamesBrand } from "./score.mjs";

export const WEIGHTS = { mention: 0.4, citation: 0.3, facts: 0.2, readiness: 0.1 };
export const PART_LABELS = { mention: "Mention", citation: "Citation", facts: "Prices right", readiness: "Readability" };
/** Engine order for the bootstrap, so cells are always drawn from the same list (the hosted order). */
export const ENGINE_ORDER = ["chatgpt", "perplexity", "gemini", "claude"];
export const PRICE_QUESTION = (brand, domain) => `How much does ${brand} (${domain}) cost per month and what are its main features?`;
/** The hosted full_check wording (packages/engine/src/integrations/deliver.ts). */
export const SCORE_TITLE = "RulerIQ Score (single check)";
export const NOT_COMPARABLE = "A single check: not comparable with a tracked Score (more questions, more runs, scheduled weekly).";

// ---------------------------------------------------------------- bootstrap and Score

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const round1 = (x) => Math.round(x * 10) / 10;
const pick = (xs, r) => xs[Math.floor(r() * xs.length)];

/** Mention: mean over cells of the mean position weight of each cell's runs, 0..100. */
export function mentionValue(cells) {
  return 100 * mean(cells.map((c) => mean(c.runs)));
}

/** Citation Authority: citation-weighted share of cited pages that appeared in an answer naming the brand, 0..100. */
export function citationValue(pages) {
  const total = pages.reduce((s, p) => s + p.citations, 0);
  if (!total) return 0;
  return (100 * pages.filter((p) => p.mentionsBrand).reduce((s, p) => s + p.citations, 0)) / total;
}

/** Price Accuracy: share of answers that stated a price and stated it correctly; 50 when none stated one. */
export function factCellsValue(cells) {
  let stated = 0;
  let correct = 0;
  for (const c of cells) for (const v of c.verdicts) if (v !== "unknown") { stated++; if (v === "correct") correct++; }
  return stated ? (100 * correct) / stated : 50;
}

export function factsEvidence(cells) {
  const all = cells.flatMap((c) => c.verdicts);
  const correct = all.filter((v) => v === "correct").length;
  const wrong = all.filter((v) => v === "wrong").length;
  return { answers: all.length, stated: correct + wrong, correct, wrong };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * The Score and its 90% margins.
 *
 * input: { mention: [{promptId, engine, runs: number[]}], cited: [{url, citations, mentionsBrand}],
 *          factCells: [{promptId, engine, verdicts: ("correct"|"wrong"|"unknown")[]}] | null,
 *          readiness: number (0..100) | null }
 *
 * `factCells` null, `readiness` null, no mention cells or no cited pages mean that part was not measured: the result
 * then has `full: false`, the part's value is null, and `score` is the weighted mean of the measured parts only
 * (weights rescaled). With every part measured the arithmetic and the random draws are the hosted computeScore's, so
 * the Score and margin agree with it (packages/engine/test/open-score-parity.test.ts).
 */
export function computeScore(input, { iterations = 2000, seed = 42, level = 0.9 } = {}) {
  const measured = {
    mention: input.mention.length > 0,
    citation: input.cited.length > 0,
    facts: Array.isArray(input.factCells),
    readiness: typeof input.readiness === "number",
  };
  const factCells = measured.facts ? input.factCells : [];
  const r = rng(seed);
  const point = {
    mention: mentionValue(input.mention),
    citation: citationValue(input.cited),
    facts: factCellsValue(factCells),
    readiness: measured.readiness ? input.readiness : 0,
  };
  const keys = Object.keys(WEIGHTS);
  const missing = keys.filter((k) => !measured[k]);
  const covered = keys.filter((k) => measured[k]).reduce((s, k) => s + WEIGHTS[k], 0);
  const combine = (m, c, f, rd) => {
    if (!missing.length) return WEIGHTS.mention * m + WEIGHTS.citation * c + WEIGHTS.facts * f + WEIGHTS.readiness * rd;
    const parts = { mention: m, citation: c, facts: f, readiness: rd };
    return covered ? keys.filter((k) => measured[k]).reduce((s, k) => s + WEIGHTS[k] * parts[k], 0) / covered : 0;
  };

  const sims = { mention: [], citation: [], facts: [], total: [] };
  for (let i = 0; i < iterations; i++) {
    const cells = input.mention.length
      ? input.mention.map(() => {
          const c = pick(input.mention, r);
          return { ...c, runs: c.runs.map(() => pick(c.runs, r)) };
        })
      : [];
    const pages = input.cited.length ? input.cited.map(() => pick(input.cited, r)) : [];
    const f = factCellsValue(
      factCells.length
        ? factCells.map(() => {
            const c = pick(factCells, r);
            return { ...c, verdicts: c.verdicts.map(() => pick(c.verdicts, r)) };
          })
        : [],
    );
    const m = mentionValue(cells);
    const c = citationValue(pages);
    sims.mention.push(m);
    sims.citation.push(c);
    sims.facts.push(f);
    sims.total.push(combine(m, c, f, point.readiness));
  }
  const band = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const lo = quantile(s, (1 - level) / 2);
    const hi = quantile(s, 1 - (1 - level) / 2);
    return round1((hi - lo) / 2);
  };
  const part = (k, value, extra = {}) => (measured[k] ? { value: round1(value), band: band(sims[k]), ...extra } : { value: null, band: null, measured: false });
  return {
    score: round1(combine(point.mention, point.citation, point.facts, point.readiness)),
    band: band(sims.total),
    full: missing.length === 0,
    partsMeasured: 4 - missing.length,
    notMeasured: missing,
    weightCovered: Math.round(covered * 100) / 100,
    components: {
      mention: part("mention", point.mention),
      citation: part("citation", point.citation),
      facts: part("facts", point.facts, { evidence: factsEvidence(factCells) }),
      readiness: measured.readiness ? { value: round1(point.readiness), band: 0 } : { value: null, band: null, measured: false },
    },
    samples: input.mention.reduce((s, c) => s + c.runs.length, 0),
  };
}

// ---------------------------------------------------------------- rank (first appearance, as the hosted matcher)

/** The brand and competitor references from brand.json, shaped like the hosted scan's (scanBrandRefs). */
export function brandRefs(brand) {
  const opts = brandOpts(brand);
  const host = String(brand.domain || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  const avoid = (brand.not_confused_with ?? []).flatMap((c) => [...(c.terms ?? []), c.domain].filter(Boolean)).map((t) => String(t).toLowerCase());
  const target = {
    names: [brand.brand, ...(brand.aliases ?? [])].filter((n) => n && String(n).trim()),
    opts: { ...opts, domain: host || undefined, avoid },
  };
  const comps = (Array.isArray(brand.competitors) ? brand.competitors : Object.keys(brand.competitors ?? {})).map((name) => ({ names: [name], opts: {} }));
  return { target, comps };
}

/** 1-based rank of the target among the brands an answer names, by first appearance; null if absent. */
export function rankOf(text, target, comps) {
  const order = [target, ...comps]
    .map((b, k) => ({ k, i: firstMentionIndex(text, b.names, b.opts) }))
    .filter((x) => x.i >= 0)
    .sort((a, z) => a.i - z.i);
  const pos = order.findIndex((x) => x.k === 0);
  return pos === -1 ? null : pos + 1;
}

/** Position weights: 1st 1.0, 2nd 0.7, 3rd 0.5, lower 0.2, absent 0. */
export function positionWeight(rank) {
  if (rank === null) return 0;
  return rank === 1 ? 1 : rank === 2 ? 0.7 : rank === 3 ? 0.5 : 0.2;
}

// ---------------------------------------------------------------- prices

const normalizeUsd = (n) => Math.round(n * 100) / 100;

const PLAN_NAME_RE =
  /\b(Free|Lite|Solo|Starter|Basic|Standard|Core|Essential|Essentials|Team|Teams|Plus|Growth|Pro|Professional|Business|Scale|Advanced|Premier|Premium|Agency|Enterprise)\b/gi;
const PLAN_AFTER_RE = /^\s*\(?\s*(?:for\s+(?:the\s+)?)?(Starter|Basic|Standard|Core|Team|Plus|Growth|Pro|Professional|Business|Scale|Advanced|Premium|Agency)\b/i;
const titleCase = (raw) => raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();

function planNameNear(before, after) {
  const b = [...before.matchAll(PLAN_NAME_RE)];
  if (b.length) return titleCase(b[b.length - 1][1]);
  const a = PLAN_AFTER_RE.exec(after);
  return a?.[1] ? titleCase(a[1]) : undefined;
}

function cadenceNear(windowText) {
  if (/billed\s+(?:annually|yearly)|annual\s+billing|\(\s*annual\s*\)|per\s+year/i.test(windowText)) return "annual";
  if (/billed\s+monthly|month-to-month|\(\s*monthly\s*\)/i.test(windowText)) return "monthly";
  return undefined;
}

/** USD Offers from JSON-LD blocks (schema.org Offer, including inside `offers` and `@graph`). */
export function offersFromJsonLd(blocks) {
  const tiers = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const types = [].concat(node["@type"] ?? []);
    if (types.includes("Offer")) {
      const price = typeof node.price === "number" ? node.price : typeof node.price === "string" ? Number(node.price) : NaN;
      const currency = typeof node.priceCurrency === "string" ? node.priceCurrency.toUpperCase() : "USD";
      if (currency === "USD" && Number.isFinite(price) && price >= 5 && price <= 5000) {
        const name = typeof node.name === "string" && node.name.trim().length <= 32 ? node.name.trim() : undefined;
        const spec = node.priceSpecification && typeof node.priceSpecification === "object" ? node.priceSpecification : undefined;
        const unitText = typeof spec?.unitText === "string" ? spec.unitText : typeof node.description === "string" ? node.description : "";
        tiers.push({ ...(name ? { plan: name } : {}), amountUsd: normalizeUsd(price), unit: /user|seat|member/i.test(unitText) ? "user/mo" : "mo" });
      }
    }
    if (node.offers) visit(node.offers);
    if (node["@graph"]) visit(node["@graph"]);
  };
  blocks.forEach(visit);
  return tiers;
}

// A dollar amount tied to a monthly period: "$20/mo", "$8.50 per user/month", "$29 a month", "$49 monthly".
const MONTHLY_PRICE_RE =
  /\$\s*(\d{1,4}(?:\.\d{1,2})?)(?![\d,.]*\s?[kKmMbBtT]\b)\s*(?:USD\s*)?(\/\s*(?:(?:user|seat|member|editor)\s*\/\s*)?(?:mo|month)\b|(?:per|a|each)\s+(?:(?:user|seat|member|editor)\s*\/\s*|(?:user|seat|member|editor)\s+(?:per\s+)?)?(?:mo|month)\b|(?:per|\/)\s*(?:user|seat|member|editor)\s*(?:per|\/)\s*(?:mo|month)\b|monthly\b)/gi;
const OWN_SITE_NOT_A_PLAN = /(?:about|around|roughly|approximately|approx\.?|~|\+|costs?|says?|said|quotes?|claims?)\s*$/;

/**
 * Monthly plan prices stated in a text, with plan name, per-seat unit and cadence when nearby. Skips figures that
 * are not subscription prices ("worth $25", "capped at $5", "$100M ARR"). `ownSite` reads the brand's own pages:
 * "starts at $79" is kept as a floor, and estimates or quotes ("about $27 a month", "Gemini says $49/mo") are not
 * plan prices.
 */
export function extractPlanTiers(text, jsonLd = [], { ownSite = false } = {}) {
  const byKey = new Map();
  const votes = new Map();
  // A plan name the site states in an Offer is a fact; a name inferred from nearby text is a guess.
  const offerNames = new Map();
  for (const offer of offersFromJsonLd(jsonLd)) {
    const key = `${offer.amountUsd}:${offer.unit}`;
    byKey.set(key, offer);
    if (offer.plan) offerNames.set(key, offer.plan);
  }
  for (const m of text.matchAll(MONTHLY_PRICE_RE)) {
    const idx = m.index ?? 0;
    const beforeShort = text.slice(Math.max(0, idx - 18), idx).toLowerCase();
    const startsAt = ownSite && /(?:starts?\s+at|starting\s+(?:at|from)|from|as\s+low\s+as)\s*$/.test(beforeShort);
    if (!startsAt && /(?:worth|over|up to|from|save|capped at|cap of|credit of|credits?)\s*$/.test(beforeShort)) continue;
    if (ownSite) {
      const sentenceStart = Math.max(text.lastIndexOf(".", idx), text.lastIndexOf("\n", idx), idx - 160);
      const sentence = text.slice(sentenceStart, idx).toLowerCase();
      if (OWN_SITE_NOT_A_PLAN.test(text.slice(Math.max(0, idx - 30), idx).toLowerCase()) || /\bsays?\b/.test(sentence)) continue;
    }
    const n = normalizeUsd(Number(m[1]));
    if (!Number.isFinite(n) || n < 5 || n > 5000) continue;
    const unit = /user|seat|member|editor/i.test(m[2] ?? "") ? "user/mo" : "mo";
    const rawBefore = text.slice(Math.max(0, idx - 42), idx);
    const rawAfter = text.slice(idx + m[0].length, Math.min(text.length, idx + m[0].length + 48));
    // Only the local clause names this price: an earlier price's name or bracket belongs to that price.
    const clause = rawBefore.split(/[.;,\n\u2014\u2013|\u00b7]/).pop() ?? rawBefore;
    const sincePrice = clause.split(/\$\s*\d/);
    const beforeWindow = sincePrice.length > 1 ? sincePrice.pop().replace(/\([^)]*\)/g, " ") : clause;
    const afterWindow = (rawAfter.split(/[.;,\n\u2014\u2013|\u00b7]/)[0] ?? rawAfter).split(/\$\s*\d/)[0] ?? "";
    const plan = planNameNear(beforeWindow, afterWindow);
    const cadence = cadenceNear(`${beforeWindow} ${afterWindow}`);
    const key = `${n}:${unit}`;
    const existing = byKey.get(key);
    if (plan) {
      const v = votes.get(key) ?? new Map();
      v.set(plan, (v.get(plan) ?? 0) + 1);
      votes.set(key, v);
    }
    const voted = votes.get(key);
    const topPlan = offerNames.get(key) ?? (voted ? [...voted.entries()].sort((a, b) => b[1] - a[1])[0][0] : undefined);
    byKey.set(key, {
      amountUsd: n,
      unit,
      ...((topPlan ?? existing?.plan) ? { plan: topPlan ?? existing?.plan } : {}),
      ...((cadence ?? existing?.cadence) ? { cadence: cadence ?? existing?.cadence } : {}),
      ...(startsAt || existing?.from ? { from: true } : {}),
    });
  }
  return [...byKey.values()].sort((a, b) => a.amountUsd - b.amountUsd || a.unit.localeCompare(b.unit));
}

/** Site facts from the brand's own page text (homepage plus pricing page) and their JSON-LD blocks. */
export function siteFactsFromText(text, jsonLd = []) {
  const planTiers = extractPlanTiers(text, jsonLd, { ownSite: true });
  const pricesUsd = [...new Set(planTiers.map((t) => t.amountUsd))].sort((a, b) => a - b);
  // Same test as the hosted site reader (ingestSite.ts).
  const hasFreePlan = /\bfree (plan|tier|forever)\b|\bfree\s*\$0\b|\$0\s*\/\s*(mo|month)\b/i.test(text);
  return { pricesUsd, planTiers, hasFreePlan };
}

/** Parsed JSON-LD blocks in an HTML page (unparseable blocks are skipped). */
export function jsonLdBlocks(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {}
  }
  return out;
}

/** Site facts from prices the user states. `floorsOnly`: the site shows starting or yearly prices only. */
export function siteFactsFromPrices(prices, { freePlan = false, floorsOnly = false } = {}) {
  const pricesUsd = [...new Set(prices.map(Number).filter((n) => Number.isFinite(n) && n > 0).map(normalizeUsd))].sort((a, b) => a - b);
  return {
    pricesUsd,
    ...(floorsOnly ? { planTiers: pricesUsd.map((amountUsd) => ({ amountUsd, unit: "mo", from: true })) } : {}),
    hasFreePlan: Boolean(freePlan),
  };
}

/** Verdict for the prices one answer states: correct, wrong, or unknown (no price stated, or nothing to check). */
export function priceVerdict(answerText, site) {
  if (!site.pricesUsd.length) return "unknown";
  const claimed = extractPlanTiers(answerText);
  if (!claimed.length) return "unknown";
  const onSite = (amount) => site.pricesUsd.some((p) => Math.abs(p - amount) < 0.01);
  let unmatched = claimed.filter((t) => !onSite(t.amountUsd));
  // A site that shows only starting or yearly prices can't refute a higher figure; only one below the floor.
  const tiers = site.planTiers ?? [];
  const floorOnly = tiers.length > 0 && (tiers.some((t) => t.from) || tiers.every((t) => t.cadence === "annual"));
  if (floorOnly && unmatched.length > 0) {
    const floor = Math.min(...site.pricesUsd);
    const below = unmatched.filter((t) => t.amountUsd < floor - 0.01);
    if (!below.length) return "unknown";
    unmatched = below;
  }
  return unmatched.length === 0 ? "correct" : "wrong";
}

const FREE_PLAN_NO =
  /\b(?:no|not|doesn['’]?t|does\s+not|don['’]?t|do\s+not|never|without|lacks?)\s+(?:currently\s+)?(?:offer|have|include|provide|come\s+with)?\s*(?:a\s+)?free\s+(?:plan|tier|version|edition|account)\b|\bno\s+free\s+(?:plan|tier|version|edition|account)\b|\bpaid[\s-]+only\b|\b(?:is|are)\s+not\s+free\b/i;
const FREE_PLAN_YES =
  /\b(?:offers?|has|have|includes?|provides?|with)\s+(?:a\s+)?free\s+(?:plan|tier|version|edition|account)\b|\bfree\s+(?:plan|tier|version|edition|account)\s+(?:is\s+)?available\b|\bforever[\s-]+free\b|\bfreemium\b/i;

/** Free-plan verdict, judged only when the site states a free plan (silence is not proof of none); else null. */
export function freePlanVerdict(answerText, site) {
  if (!site.hasFreePlan) return null;
  if (FREE_PLAN_NO.test(answerText)) return "wrong";
  if (FREE_PLAN_YES.test(answerText)) return "correct";
  return "unknown";
}

// ---------------------------------------------------------------- answers to Score input

/** Splits a saved answer into its text and the cited URLs (the "Sources:" list ask.mjs appends, else inline links). */
export function parseAnswer(raw) {
  const s = String(raw);
  const at = s.search(/\n\s*Sources:\s*\n/);
  if (at === -1) {
    const urls = new Set();
    for (const m of s.matchAll(/https?:\/\/[^\s)<>\]"'`]+/g)) urls.add(m[0].replace(/[.,;:!?]+$/, ""));
    return { text: s.trim(), citations: [...urls] };
  }
  const citations = [];
  for (const line of s.slice(at).split("\n")) {
    const m = line.match(/^\s*-\s*(https?:\/\/\S+)\s*$/);
    if (m && !citations.includes(m[1])) citations.push(m[1]);
  }
  return { text: s.slice(0, at).trim(), citations };
}

const engineRank = (e) => (ENGINE_ORDER.includes(e) ? ENGINE_ORDER.indexOf(e) : ENGINE_ORDER.length);

/**
 * Builds the Score input from answers.
 *
 * questions: [{id, text, branded?}] in order; answers: [{questionId, engine, run, text, citations}];
 * site: site facts (siteFactsFromText / siteFactsFromPrices) or null; readiness: 0..100 or null.
 *
 * Mention and Citation use questions that are not branded and do not name the brand (score.mjs questionNamesBrand).
 * Price Accuracy uses the branded questions, and is not measured when there is no branded answer or no site price.
 */
export function buildScoreInput({ brand, questions, answers, site = null, readiness = null }) {
  const { target, comps } = brandRefs(brand);
  const mention = [];
  const citeCounts = new Map();
  const factCells = [];
  for (const q of questions) {
    const eligible = q.branded !== true && !questionNamesBrand(q, brand);
    const engines = [...new Set(answers.filter((a) => a.questionId === q.id).map((a) => a.engine))].sort((a, b) => engineRank(a) - engineRank(b) || a.localeCompare(b));
    for (const engine of engines) {
      const runs = answers.filter((a) => a.questionId === q.id && a.engine === engine).sort((a, b) => a.run - b.run);
      const weights = [];
      const verdicts = [];
      for (const a of runs) {
        const rank = rankOf(a.text, target, comps);
        weights.push(positionWeight(rank));
        if (eligible) {
          for (const url of a.citations ?? []) {
            const p = citeCounts.get(url) ?? { url, citations: 0, mentionsBrand: false };
            p.citations += 1;
            if (rank !== null) p.mentionsBrand = true;
            citeCounts.set(url, p);
          }
        }
        if (q.branded === true && site) {
          verdicts.push(priceVerdict(a.text, site));
          const free = freePlanVerdict(a.text, site);
          if (free) verdicts.push(free);
        }
      }
      if (verdicts.length) factCells.push({ promptId: q.id, engine, verdicts });
      if (eligible && weights.length) mention.push({ promptId: q.id, engine, runs: weights });
    }
  }
  const pricesKnown = Boolean(site && site.pricesUsd.length);
  return {
    mention,
    cited: [...citeCounts.values()],
    factCells: pricesKnown && factCells.length ? factCells : null,
    readiness: typeof readiness === "number" && Number.isFinite(readiness) ? Math.max(0, Math.min(100, readiness)) : null,
  };
}

/** Reads answers/<engine>/<questionId>-r<run>.md under an audit folder. */
export function readAnswers(answersDir, questionIds) {
  const out = [];
  if (!fs.existsSync(answersDir)) return out;
  for (const engine of fs.readdirSync(answersDir).sort()) {
    const dir = path.join(answersDir, engine);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      const m = file.match(/^(.+?)(?:-r(\d+))?\.md$/);
      if (!m || !questionIds.has(m[1])) continue;
      out.push({ questionId: m[1], engine, run: Number(m[2] || 1), ...parseAnswer(fs.readFileSync(path.join(dir, file), "utf8")) });
    }
  }
  return out;
}

/** Site facts for an audit: brand.json `prices` first, else audit/site-text.txt saved from the brand's own pages. */
export function auditSiteFacts(dir, brand) {
  if (Array.isArray(brand.prices) && brand.prices.length) {
    return siteFactsFromPrices(brand.prices, { freePlan: brand.free_plan === true, floorsOnly: brand.prices_are_floors === true });
  }
  const textFile = path.join(dir, "site-text.txt");
  if (fs.existsSync(textFile)) return siteFactsFromText(fs.readFileSync(textFile, "utf8"));
  return null;
}

/** Site readability score from audit/site.json (the ruleriq-readability --json output), or null. */
export function auditReadiness(dir) {
  const file = path.join(dir, "site.json");
  if (!fs.existsSync(file)) return null;
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof s.score === "number" ? s.score : null;
  } catch {
    return null;
  }
}

/** Why each missing part is missing, in words. */
export function notMeasuredReasons(input, site) {
  const out = {};
  if (!input.mention.length) out.mention = "every question names the brand, so none can be scored";
  if (!input.cited.length) out.citation = "no answer cited a page on the scored questions";
  if (input.factCells === null) {
    out.facts = !site || !site.pricesUsd.length ? "no prices from the brand's own site to check against" : "no answers to a branded price question";
  }
  if (input.readiness === null) out.readiness = "no site readability check";
  return out;
}

/**
 * Scores an audit folder. `site` and `readiness` override what the folder holds (the self-hosted MCP passes what it
 * fetched); leave them undefined to read brand.json prices or site-text.txt, and site.json.
 */
export function scoreFullAudit(dir, answersDir = path.join(dir, "answers"), { site, readiness } = {}) {
  const brand = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  const answers = readAnswers(answersDir, new Set(questions.map((q) => q.id)));
  if (site === undefined) site = auditSiteFacts(dir, brand);
  if (readiness === undefined) readiness = auditReadiness(dir);
  const input = buildScoreInput({ brand, questions, answers, site, readiness });
  const result = computeScore(input);
  return { brand: brand.brand, answers: answers.length, ...result, reasons: notMeasuredReasons(input, site) };
}

// ---------------------------------------------------------------- text

const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** The Score block, in words. Never calls a partial number the Score. */
export function renderScore(result, { title = SCORE_TITLE } = {}) {
  const lines = [];
  if (result.full) {
    lines.push(`${title}: ${fmt(result.score)} ± ${fmt(result.band)} (90% margin of error).`);
    lines.push(NOT_COMPARABLE);
  } else {
    const names = result.notMeasured.map((k) => PART_LABELS[k]);
    lines.push(`${title}: not available. ${names.join(" and ")} ${names.length > 1 ? "were" : "was"} not measured, so only ${result.partsMeasured} of 4 parts could be scored.`);
    lines.push(`Measured parts only (weights rescaled to cover ${Math.round(result.weightCovered * 100)}% of the Score): ${fmt(result.score)} ± ${fmt(result.band)}. This is NOT the RulerIQ Score and is not comparable with one.`);
  }
  const c = result.components;
  const w = (k) => `${Math.round(WEIGHTS[k] * 100)}%`;
  const why = (k) => (result.reasons?.[k] ? ` (${result.reasons[k]})` : "");
  for (const k of ["mention", "citation"]) {
    lines.push(c[k].value === null ? `- ${PART_LABELS[k]} (${w(k)}): not available${why(k)}` : `- ${PART_LABELS[k]} (${w(k)}): ${fmt(c[k].value)} ± ${fmt(c[k].band)}`);
  }
  if (c.facts.value === null) lines.push(`- Prices right (${w("facts")}): not available${why("facts")}`);
  else {
    const e = c.facts.evidence;
    const how = e.stated ? `${e.correct} of ${e.stated} answers that stated a price were right` : `none of ${e.answers} answers stated a price, so it sits at 50`;
    lines.push(`- Prices right (${w("facts")}): ${fmt(c.facts.value)} ± ${fmt(c.facts.band)} (${how})`);
  }
  lines.push(c.readiness.value === null ? `- Readability (${w("readiness")}): not available${why("readiness")}` : `- Readability (${w("readiness")}): ${fmt(c.readiness.value)}`);
  return lines.join("\n");
}

function main(argv) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log("Usage: node score-full.mjs <audit-dir> [--answers <dir>] [--out <file>] [--json]");
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const answersDir = flag("--answers") ? path.resolve(flag("--answers")) : path.join(dir, "answers");
  const out = flag("--out") || (flag("--answers") ? path.join(dir, `score-${path.basename(answersDir)}.json`) : path.join(dir, "score.json"));
  const r = scoreFullAudit(dir, answersDir);
  fs.writeFileSync(out, JSON.stringify(r, null, 2) + "\n");
  if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else console.log(`${r.brand}\n${renderScore(r)}\nWrote ${out}`);
  return 0;
}

if (process.argv[1]?.endsWith("score-full.mjs")) process.exitCode = main(process.argv.slice(2));
