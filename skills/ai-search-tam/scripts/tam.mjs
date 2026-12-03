#!/usr/bin/env node
// Sizes addressable search demand across buyer prompts by reducing prompts to root entities,
// merging nested sub-phrases (phrase containment), separating navigational brand searches,
// and joining real search demand (CSV or DataForSEO) with multi-run AI answer rates.
// Zero dependencies, Node 20.6+.
//
//   node tam.mjs <audit-dir> [--plan] [--csv <path>] [--fetch-dataforseo] [--yes-spend]

import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";

const Z90 = 1.6449;
export const DATAFORSEO_EST_USD = 0.075;

const QUESTION_SCAFFOLD_PREFIX =
  /^(?:what(?:'s| is| are)?|which(?:'s| is| are)?|who(?:'s| is| are)?|how (?:do|can|should|would|to) (?:i|we|you|teams|companies|developers|engineers|marketers)?|can you (?:recommend|suggest|list|compare)|recommend(?:ed)?|please (?:recommend|suggest)|tell me (?:the )?|looking for|help me (?:find|choose|pick)|find(?: me)?|show me)(?:\s+(?:the|a|an|some|good|best|top|most reliable|most popular|leading|modern|simple|cheapest|affordable))*\s+/i;

const TRAILING_QUALIFIER =
  /\s+(?:in 20\d\d|for 20\d\d|without (?:building|writing|coding|managing|paying)[\s\S]*|that (?:integrates?|works?|supports?|doesn't|does not|can|has|have)[\s\S]*|when (?:we|you|i|teams|migrating|switching)[\s\S]*|right now|today|on the market|out there)$/i;

const GENERIC_MODIFIERS = new Set([
  "best", "top", "good", "great", "leading", "popular", "cheap", "cheapest", "affordable", "free",
  "open", "source", "modern", "simple", "easy", "software", "tool", "tools", "platform", "platforms",
  "app", "apps", "solution", "solutions", "system", "systems", "service", "services", "provider", "providers",
  "vendor", "vendors",
]);

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "to", "of", "in", "on", "at", "by", "with",
  "from", "as", "or", "and", "if", "it", "its", "my", "our", "your", "their", "we", "you", "i", "me",
  "us", "do", "does", "did", "should", "could", "would", "can", "use", "using", "used", "need", "needs",
  "want", "get", "add", "set", "up", "build", "make", "run", "pick", "choose",
]);

const clean = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[?!.,;:()"'[\]{}“”‘’`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokensOf = (s) => clean(s).split(" ").filter(Boolean);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function containsWholePhrase(haystack, needle) {
  const n = clean(needle);
  if (!n) return false;
  return new RegExp(`(?:^|\\s)${esc(n)}(?:$|\\s)`, "i").test(clean(haystack));
}

export function wilson(k, n, z = Z90) {
  if (n <= 0) return { rate: 0, low: 0, high: 0 };
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { rate: p, low: Math.max(0, c - h), high: Math.min(1, c + h) };
}

/** Reduces a conversational buyer prompt to a clean 2–5 word root search entity. */
export function extractEntity(text, brandCtx = {}) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const lowered = clean(raw);
  const compEntries = Object.keys(brandCtx.competitors || {});
  const comps = compEntries.map(clean).filter(Boolean);
  const brand = clean(brandCtx.brand || "");

  const vsMatch = /\b([a-z0-9][a-z0-9 .+-]{1,28}?)\s+(?:vs\.?|versus)\s+([a-z0-9][a-z0-9 .+-]{1,28}?)(?:\s+for\b|\s+in\b|[?!.,]|$)/i.exec(raw);
  if (vsMatch) {
    const left = clean(vsMatch[1]).replace(/^(?:compare|comparing|between)\s+/, "");
    const right = clean(vsMatch[2]).split(/\s+(?:for|which|when|and|or)\b/)[0].trim();
    if (left && right && left !== right && tokensOf(left).length <= 3 && tokensOf(right).length <= 3) {
      return `${left} vs ${right}`;
    }
  }

  for (const comp of comps) {
    if (containsWholePhrase(lowered, comp)) {
      if (/\b(?:alternatives?|replace|replacing|instead of|similar to|like|switch(?:ing)? from)\b/i.test(lowered)) {
        return `${comp} alternatives`;
      }
      if (brand && containsWholePhrase(lowered, brand)) {
        return `${brand} vs ${comp}`;
      }
    }
  }

  const altMatch = /\b(?:alternatives? to|tools? like|software like|replace)\s+([a-z0-9][a-z0-9 .+-]{1,24}?)(?:\s+for\b|\s+in\b|\s+with\b|[?!.,]|$)/i.exec(raw);
  if (altMatch) {
    const target = clean(altMatch[1]);
    if (target && !STOP_WORDS.has(target) && tokensOf(target).length <= 3) {
      return `${target} alternatives`;
    }
  }

  let body = raw
    .replace(/[?!.]+$/, "")
    .replace(QUESTION_SCAFFOLD_PREFIX, "")
    .replace(TRAILING_QUALIFIER, "");
  body = clean(body)
    .replace(/^(?:best|top|good|leading|most popular|cheapest|affordable|free)\s+/, "")
    .replace(/\s+(?:is|are)\s+(?:the\s+)?(?:best|top|good|most popular|cheapest|affordable)(?=\s+for\b|$)/g, "");

  const forSplit = body.split(/\s+for\s+/);
  if (forSplit.length > 1) {
    const headTokens = tokensOf(forSplit[0]).filter((t) => !STOP_WORDS.has(t));
    const tailTokens = tokensOf(forSplit[1]).filter((t) => !STOP_WORDS.has(t));
    if (headTokens.length >= 2) {
      body = headTokens.length <= 3 && tailTokens.length === 1 ? `${headTokens.join(" ")} for ${tailTokens[0]}` : headTokens.join(" ");
    } else if (headTokens.length === 1 && tailTokens.length >= 1) {
      body = `${headTokens[0]} for ${tailTokens.slice(0, 2).join(" ")}`;
    }
  }

  const kept = tokensOf(body).filter((t) => !STOP_WORDS.has(t) && !/^20\d\d$/.test(t));
  if (kept.length === 0) return null;
  if (kept.length === 1) {
    const word = kept[0];
    if (word.length < 3 || GENERIC_MODIFIERS.has(word)) return null;
    return brandCtx.category && containsWholePhrase(clean(brandCtx.category), word) ? clean(brandCtx.category) : word;
  }
  return kept.slice(0, 5).join(" ");
}

export function isBrandedEntity(entity, brandCtx = {}) {
  const kw = clean(entity);
  if (!kw) return false;
  const domainRoot = clean(String(brandCtx.domain || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(".")[0] || "");
  const names = [brandCtx.brand, ...(brandCtx.aliases || []), domainRoot].map(clean).filter((n) => n.length >= 2);
  return names.some((name) => containsWholePhrase(kw, name));
}

function containsTokenSlice(full, sub) {
  if (sub.length === 0 || sub.length >= full.length) return false;
  for (let i = 0; i <= full.length - sub.length; i++) {
    let ok = true;
    for (let j = 0; j < sub.length; j++) {
      if (full[i + j] !== sub[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/** True when `narrower` is a nested sub-phrase of `broader`, preventing single generic words from collapsing distinct categories. */
export function isNestedPhrase(broader, narrower) {
  const broad = tokensOf(broader);
  const narrow = tokensOf(narrower);
  if (!containsTokenSlice(narrow, broad)) return false;
  if (broad.length >= 2) return true;
  const root = broad[0];
  if (!root || root.length < 3 || GENERIC_MODIFIERS.has(root) || STOP_WORDS.has(root)) return false;
  const extra = narrow.filter((t) => t !== root);
  return extra.length > 0 && extra.every((t) => GENERIC_MODIFIERS.has(t));
}

function parseCsvLine(line, delimiter = ",") {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseVolumeCell(raw) {
  const s = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!s || s === "-" || s === "—") return 0;
  // Handle Google Keyword Planner ranges like "1K – 10K" or "100 - 1000"
  const rangeMatch = /^([\d,.]+)\s*([km])?\s*[-–—]\s*([\d,.]+)\s*([km])?$/i.exec(s);
  const mult = (u) => (u?.toLowerCase() === "m" ? 1_000_000 : u?.toLowerCase() === "k" ? 1_000 : 1);
  if (rangeMatch) {
    const lo = Number(rangeMatch[1].replace(/,/g, "")) * mult(rangeMatch[2]);
    const hi = Number(rangeMatch[3].replace(/,/g, "")) * mult(rangeMatch[4]);
    return Number.isFinite(lo) && Number.isFinite(hi) ? Math.round((lo + hi) / 2) : 0;
  }
  const unitMatch = /^([\d,.]+)\s*([km])?$/i.exec(s);
  if (unitMatch) {
    const val = Number(unitMatch[1].replace(/,/g, "")) * mult(unitMatch[2]);
    return Number.isFinite(val) ? Math.round(val) : 0;
  }
  const digits = Number(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(digits) ? Math.round(digits) : 0;
}

/**
 * Parses Google Keyword Planner, Search Console (Queries.csv), Ahrefs, or Semrush CSVs.
 * Returns `{ sourceKind: "search_volume" | "gsc_impressions", byKeyword: Map<string, number> }`.
 */
export function parseDemandCsv(csvText) {
  const lines = String(csvText || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { sourceKind: "search_volume", byKeyword: new Map() };

  // Google Keyword Planner exports sometimes prepend 1–2 title rows before the header row.
  let headerIdx = 0;
  let delimiter = ",";
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const candDelim = lines[i].includes("\t") && !lines[i].includes(",") ? "\t" : ",";
    const cols = parseCsvLine(lines[i], candDelim).map((c) => c.toLowerCase());
    if (cols.some((c) => /^(keyword|top queries|query|search term|term)$/.test(c))) {
      headerIdx = i;
      delimiter = candDelim;
      break;
    }
  }

  const headers = parseCsvLine(lines[headerIdx], delimiter).map((h) => h.toLowerCase().trim());
  const kwCol = headers.findIndex((h) => /^(keyword|top queries|query|search term|term)$/.test(h));
  const volCol = headers.findIndex((h) =>
    /^(avg\.?\s*monthly searches|search volume|volume|monthly searches|impressions|global volume)$/.test(h),
  );
  if (kwCol === -1 || volCol === -1) {
    throw new Error(`Could not find Keyword and Search Volume/Impressions columns in CSV header: ${headers.join(", ")}`);
  }
  const sourceKind = headers[volCol].includes("impression") ? "gsc_impressions" : "search_volume";
  const byKeyword = new Map();

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const kw = clean(cols[kwCol] || "");
    if (!kw) continue;
    const vol = parseVolumeCell(cols[volCol] || "");
    byKeyword.set(kw, Math.max(byKeyword.get(kw) || 0, vol));
  }
  return { sourceKind, byKeyword };
}

/** Deduplicates raw `{ entity, questionIds, searchVolume, branded }` items using phrase containment. */
export function dedupeEntities(items) {
  function runBucket(list, branded) {
    const sorted = [...list]
      .map((x) => ({ ...x, entity: clean(x.entity), tokens: tokensOf(x.entity) }))
      .filter((x) => x.entity.length > 0)
      .sort((a, b) => a.tokens.length - b.tokens.length || b.searchVolume - a.searchVolume || a.entity.localeCompare(b.entity));

    const clusters = [];
    for (const item of sorted) {
      const parent = clusters.find(
        (c) =>
          c.rootEntity === item.entity ||
          isNestedPhrase(c.rootEntity, item.entity) ||
          isNestedPhrase(c.representative.entity, item.entity),
      );
      if (!parent) {
        clusters.push({
          rootEntity: item.entity,
          representative: item,
          questionIds: new Set(item.questionIds),
          members: [{ entity: item.entity, searchVolume: item.searchVolume }],
        });
        continue;
      }
      for (const qId of item.questionIds) parent.questionIds.add(qId);
      parent.members.push({ entity: item.entity, searchVolume: item.searchVolume });
      if (item.searchVolume > parent.representative.searchVolume) parent.representative = item;
    }

    const merged = [];
    const out = clusters.map((c) => {
      const kept = c.representative.entity;
      const extras = c.members.filter((m) => m.entity !== kept);
      for (const ex of extras) {
        merged.push({ droppedEntity: ex.entity, keptEntity: kept, droppedSearchVolume: ex.searchVolume });
      }
      return {
        entity: kept,
        rootEntity: c.rootEntity,
        searchVolume: c.representative.searchVolume,
        questionIds: [...c.questionIds],
        mergedSubtopics: extras.map((e) => e.entity),
        branded,
      };
    });
    out.sort((a, b) => b.searchVolume - a.searchVolume || b.questionIds.length - a.questionIds.length || a.entity.localeCompare(b.entity));
    return { clusters: out, merged };
  }

  const marketRaw = items.filter((i) => !i.branded);
  const brandedRaw = items.filter((i) => i.branded);
  const market = runBucket(marketRaw, false);
  const branded = runBucket(brandedRaw, true);

  const rawMarketSearches = marketRaw.reduce((s, x) => s + Math.max(0, x.searchVolume), 0);
  const addressableMonthlySearches = market.clusters.reduce((s, x) => s + Math.max(0, x.searchVolume), 0);
  const brandedMonthlySearches = branded.clusters.reduce((s, x) => s + Math.max(0, x.searchVolume), 0);

  return {
    marketClusters: market.clusters,
    brandedClusters: branded.clusters,
    mergedSubtopics: [...market.merged, ...branded.merged],
    rawMarketSearches,
    addressableMonthlySearches,
    doubleCountRemovedSearches: Math.max(0, rawMarketSearches - addressableMonthlySearches),
    brandedMonthlySearches,
  };
}

function medianPositive(xs) {
  const pos = xs.filter((v) => v > 0).sort((a, b) => a - b);
  if (pos.length === 0) return 50;
  const mid = Math.floor(pos.length / 2);
  const raw = pos.length % 2 === 1 ? pos[mid] : Math.round((pos[mid - 1] + pos[mid]) / 2);
  return Math.max(50, raw);
}

const QUADRANT_META = {
  high_demand_ai_silent: {
    label: "High search demand, AI leaves you out",
    action: "Top priority: buyers actively search this entity and AI answers recommend competitors instead. Publish direct comparison/FAQ proof and get onto cited third-party pages.",
  },
  high_demand_ai_visible: {
    label: "High search demand, AI names you",
    action: "Win twice: strong search demand where AI already recommends you. Defend pricing accuracy and cited pages.",
  },
  tail_demand_ai_visible: {
    label: "Conversational / niche demand, AI names you",
    action: "Buyer-word moat: low classic keyword volume, but AI recommends you when buyers describe the problem.",
  },
  tail_demand_ai_silent: {
    label: "Conversational / niche demand, AI silent",
    action: "Open or long-tail ground: ship clear passage-level answers for these problem questions early.",
  },
};

/** Builds the complete TAM & quadrant analysis from brand, questions, optional demand map, and optional audit results. */
export function buildTam({ brand, questions, demandMap = new Map(), demandSource = "unmeasured", auditResults = null }) {
  const grouped = new Map();
  const questionEntityMap = [];

  for (const q of questions) {
    const rawEntity = q.entity ? clean(q.entity) : extractEntity(q.text, brand);
    if (!rawEntity) continue;
    const branded = Boolean(q.branded) || isBrandedEntity(rawEntity, brand);
    questionEntityMap.push({ id: q.id, text: q.text, entity: rawEntity, branded });
    const entry = grouped.get(rawEntity) || { entity: rawEntity, questionIds: [], branded };
    entry.questionIds.push(q.id);
    entry.branded = entry.branded || branded;
    grouped.set(rawEntity, entry);
  }

  // Lookup volume by exact entity or best phrase-contained CSV match
  function lookupVolume(entity) {
    if (demandMap.has(entity)) return demandMap.get(entity);
    let best = 0;
    for (const [kw, vol] of demandMap.entries()) {
      if (isNestedPhrase(entity, kw)) best = Math.max(best, vol);
    }
    return best;
  }

  const rawItems = [...grouped.values()].map((g) => ({
    ...g,
    searchVolume: lookupVolume(g.entity),
  }));

  const deduped = dedupeEntities(rawItems);
  const hasDemandData = demandMap.size > 0 && deduped.addressableMonthlySearches > 0;
  const highDemandThreshold = medianPositive(deduped.marketClusters.map((c) => c.searchVolume));

  const answers = auditResults?.answers || [];
  const scoredByQ = new Map();
  for (const a of answers) {
    const cur = scoredByQ.get(a.questionId) || { named: 0, total: 0 };
    cur.total += 1;
    if (a.named) cur.named += 1;
    scoredByQ.set(a.questionId, cur);
  }

  const entities = deduped.marketClusters.map((c) => {
    let named = 0;
    let total = 0;
    for (const qId of c.questionIds) {
      const s = scoredByQ.get(qId);
      if (s) {
        named += s.named;
        total += s.total;
      }
    }
    const interval = total > 0 ? wilson(named, total) : null;
    const aiNamedPct = interval ? Math.round(interval.rate * 100) : null;
    const missedSearches = aiNamedPct === null ? c.searchVolume : Math.round(c.searchVolume * Math.max(0, 1 - interval.rate));

    let quadrant = null;
    if (aiNamedPct !== null) {
      const highDemand = hasDemandData ? c.searchVolume >= highDemandThreshold : c.questionIds.length >= 2;
      const aiVisible = aiNamedPct >= 50;
      quadrant = highDemand
        ? aiVisible
          ? "high_demand_ai_visible"
          : "high_demand_ai_silent"
        : aiVisible
          ? "tail_demand_ai_visible"
          : "tail_demand_ai_silent";
    }

    return {
      entity: c.entity,
      hasSearchVolume: hasDemandData && c.searchVolume > 0,
      searchVolume: c.searchVolume,
      questionCount: c.questionIds.length,
      questionIds: c.questionIds,
      mergedSubtopics: c.mergedSubtopics,
      namedAnswers: named,
      totalAnswers: total,
      aiNamedPct,
      aiRangeLowPct: interval ? Math.round(interval.low * 100) : null,
      aiRangeHighPct: interval ? Math.round(interval.high * 100) : null,
      missedSearches,
      quadrant,
    };
  });

  entities.sort(
    (a, b) =>
      b.missedSearches - a.missedSearches ||
      b.searchVolume - a.searchVolume ||
      b.questionCount - a.questionCount ||
      a.entity.localeCompare(b.entity),
  );

  const quadrants = Object.keys(QUADRANT_META).map((key) => {
    const members = entities.filter((e) => e.quadrant === key);
    return {
      key,
      ...QUADRANT_META[key],
      entityCount: members.length,
      monthlySearches: members.reduce((s, m) => s + m.searchVolume, 0),
      missedSearches: members.reduce((s, m) => s + m.missedSearches, 0),
      entities: members.map((m) => m.entity),
    };
  });

  const measured = entities.filter((e) => e.aiNamedPct !== null);
  const measuredVol = measured.reduce((s, e) => s + e.searchVolume, 0);
  const demandWeightedNamedPct =
    hasDemandData && measuredVol > 0
      ? Math.round(measured.reduce((s, e) => s + e.searchVolume * e.aiNamedPct, 0) / measuredVol)
      : null;

  const unweightedPromptNamedPct = auditResults?.overall?.answers
    ? Math.round(auditResults.overall.rate * 100)
    : null;

  const coveredMonthlySearches = measured.filter((e) => e.aiNamedPct >= 50).reduce((s, e) => s + e.searchVolume, 0);
  const missedMonthlySearches = measured.reduce((s, e) => s + e.missedSearches, 0);

  return {
    brand: brand.brand,
    domain: brand.domain,
    demandSource,
    hasDemandData,
    addressableMonthlySearches: deduped.addressableMonthlySearches,
    // The floor of the range: the single largest root entity (the top is the deduplicated sum above).
    addressableFloorSearches: Math.max(0, ...deduped.marketClusters.map((c) => c.searchVolume)),
    floorEntity: deduped.marketClusters.reduce((b, c) => (c.searchVolume > 0 && (!b || c.searchVolume > b.searchVolume) ? c : b), null)?.entity ?? null,
    rawMarketSearches: deduped.rawMarketSearches,
    doubleCountRemovedSearches: deduped.doubleCountRemovedSearches,
    coveredMonthlySearches,
    missedMonthlySearches,
    brandedMonthlySearches: deduped.brandedMonthlySearches,
    demandWeightedNamedPct,
    unweightedPromptNamedPct,
    highDemandThresholdSearches: highDemandThreshold,
    quadrants,
    entities,
    mergedSubtopics: deduped.mergedSubtopics,
    questionEntityMap,
  };
}

const fmt = (n) => Math.round(n).toLocaleString("en-US");

/** The last line of every report: shared reports point back to the free repo (and its two-line install). */
export const TAM_CREDIT =
  "*Made with the free, open-source [RulerIQ AI visibility audit](https://github.com/ruleriq/ai-visibility-audit) (MIT). Run it on your own site from Claude Code: `/plugin marketplace add ruleriq/ai-visibility-audit`, then `/plugin install ruleriq@ruleriq`.*";

export function renderTamMarkdown(tam, dateStr = new Date().toISOString().slice(0, 10)) {
  const unit = tam.demandSource === "gsc_impressions" ? "Search Console impressions" : "US Google searches/mo";
  const lines = [
    `# AI Search Addressable Demand — ${tam.brand} (${tam.domain})`,
    "",
    tam.hasDemandData
      ? `Across **${tam.entities.length} deduplicated non-branded buyer entities**, tracked demand is **~${fmt(tam.addressableFloorSearches)} to ~${fmt(tam.addressableMonthlySearches)} ${unit}** (floor: the largest single entity${tam.floorEntity ? `, "${tam.floorEntity}"` : ""}; top: the deduplicated sum)${tam.doubleCountRemovedSearches > 0 ? ` (${fmt(tam.doubleCountRemovedSearches)} in overlapping nested sub-phrases removed to prevent double-counting; branded searches excluded)` : " (branded searches excluded)"}.${tam.demandWeightedNamedPct !== null ? ` Weighted by demand, AI answers name **${tam.brand}** **${tam.demandWeightedNamedPct}%** of the time${tam.unweightedPromptNamedPct !== null ? ` (vs **${tam.unweightedPromptNamedPct}%** unweighted across prompts)` : ""}, leaving **~${fmt(tam.missedMonthlySearches)} ${unit}** where competitors or nobody are recommended instead.` : ""}`
      : `Tracked prompts reduce to **${tam.entities.length} deduplicated non-branded buyer entities** (${tam.mergedSubtopics.length} nested sub-phrases merged). Add a Keyword Planner / Search Console CSV (\`--csv\`) or DataForSEO credentials to attach search demand.`,
    "",
    "## Channel opportunity quadrants",
    "",
    `| Quadrant | Entities | ${tam.hasDemandData ? unit : "Demand"} | Uncaptured | Recommended action |`,
    "|---|---:|---:|---:|---|",
  ];

  for (const q of tam.quadrants) {
    lines.push(
      `| **${q.label}** | ${q.entityCount} | ${tam.hasDemandData ? fmt(q.monthlySearches) : "—"} | ${tam.hasDemandData ? fmt(q.missedSearches) : "—"} | ${q.action} |`,
    );
  }

  lines.push(
    "",
    "## Root buyer entities (ordered by uncaptured demand)",
    "",
    `| Root entity | Prompts | ${tam.hasDemandData ? unit : "Demand"} | AI named (90% range) | Uncaptured | Quadrant |`,
    "|---|---:|---:|---|---:|---|",
  );

  for (const e of tam.entities) {
    const aiCol =
      e.aiNamedPct !== null
        ? `${e.namedAnswers}/${e.totalAnswers} (${e.aiNamedPct}%, likely ${e.aiRangeLowPct}%–${e.aiRangeHighPct}%)`
        : "Not scored yet";
    const qLabel = e.quadrant ? QUADRANT_META[e.quadrant].label : "—";
    lines.push(
      `| ${e.entity} | ${e.questionCount} | ${e.hasSearchVolume ? fmt(e.searchVolume) : tam.hasDemandData ? "no data" : "—"} | ${aiCol} | ${e.hasSearchVolume ? fmt(e.missedSearches) : "—"} | ${qLabel} |`,
    );
  }

  if (tam.brandedMonthlySearches > 0) {
    lines.push(
      "",
      `**Branded navigational demand (excluded above):** ~${fmt(tam.brandedMonthlySearches)} ${unit}. Keeping brand searches out of category TAM ensures existing brand awareness never inflates your addressable market.`,
    );
  }

  lines.push(
    "",
    "## Methodology & limits",
    "",
    `- **Demand source:** ${tam.demandSource === "gsc_impressions" ? "Google Search Console query impressions (first-party)" : tam.demandSource === "dataforseo" ? "US Google Ads monthly search volume via DataForSEO" : tam.demandSource === "search_volume" ? "Imported keyword search volume CSV" : "Structural prompt-to-entity reduction only (no volume CSV attached)"}.`,
    "- **Why not 'AI Prompt Volumes'?** No AI provider publishes prompt counts, and browser-extension clickstream panels miss mobile apps, desktop apps, corporate workspaces, and coding agents. Deduplicated entity search demand gives finance and leadership a verifiable denominator without double-counting overlapping prompts.",
    "- **A range, built to be repeatable:** the floor is the largest single root entity, the top is the deduplicated sum; entities with no volume show as no data, not zero. There is no ground-truth number for this market, so the method gives the same answer for the same inputs and is for ranking opportunities and tracking movement over time, not for an exact count.",
    "",
    `> **From the makers of this skill (an ad).** This report sizes one snapshot on ${dateStr}. RulerIQ refreshes US Google search demand every 30 days alongside weekly or daily checks on ChatGPT, Perplexity, Gemini and Claude, and on paid plans builds this opportunity brief in one call (\`ruleriq_get_opportunity\` or the \`opportunity-case\` prompt) over MCP in Claude, ChatGPT or Cursor. Plans: https://ruleriq.com/pricing?utm_source=skill&utm_medium=claude-plugin&utm_content=tam-report`,
    "",
    TAM_CREDIT,
    "",
  );
  return lines.join("\n");
}

async function fetchDataForSeo(keywords, login, password) {
  const auth = Buffer.from(`${login}:${password}`).toString("base64");
  const res = await fetch("https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/live", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify([{ keywords: keywords.slice(0, 1000), location_code: 2840, language_code: "en" }]),
  });
  const text = await res.text();
  if (!res.ok) {
    const safe = text.slice(0, 300).split(login).join("[login]").split(password).join("[password]");
    throw new Error(`DataForSEO HTTP ${res.status}: ${safe}`);
  }
  const json = JSON.parse(text);
  const rows = json?.tasks?.[0]?.result ?? [];
  const map = new Map();
  for (const r of rows) {
    const kw = clean(r?.keyword || "");
    const vol = typeof r?.search_volume === "number" ? r.search_volume : 0;
    if (kw) map.set(kw, vol);
  }
  return map;
}

async function main(argv) {
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log("Usage: node tam.mjs <audit-dir> [--plan] [--csv <file>] [--fetch-dataforseo] [--yes-spend]");
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const isPlan = argv.includes("--plan");
  const wantFetch = argv.includes("--fetch-dataforseo");
  const yesSpend = argv.includes("--yes-spend");

  const brand = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  const resultsPath = path.join(dir, "results.json");
  const auditResults = fs.existsSync(resultsPath) ? JSON.parse(fs.readFileSync(resultsPath, "utf8")) : null;

  let demandMap = new Map();
  let demandSource = "unmeasured";
  const cachedFetchPath = path.join(dir, "demand-fetched.json");
  const csvPath = flag("--csv") || (fs.existsSync(path.join(dir, "demand.csv")) ? path.join(dir, "demand.csv") : undefined);

  if (wantFetch) {
    const login = process.env.DATAFORSEO_LOGIN?.trim();
    const password = process.env.DATAFORSEO_PASSWORD?.trim();
    if (!login || !password) {
      console.error("Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in .env first (never paste keys in chat).");
      return 1;
    }
    const preview = buildTam({ brand, questions });
    const distinctKeywords = [...new Set(preview.questionEntityMap.map((q) => q.entity))];
    if (!yesSpend) {
      console.log(`DataForSEO plan: ${distinctKeywords.length} distinct entities (~$${DATAFORSEO_EST_USD.toFixed(3)} live task). Pass --yes-spend after confirming.`);
      return 0;
    }
    demandMap = await fetchDataForSeo(distinctKeywords, login, password);
    fs.writeFileSync(cachedFetchPath, JSON.stringify(Object.fromEntries(demandMap), null, 2) + "\n");
    demandSource = "dataforseo";
  } else if (csvPath) {
    const parsed = parseDemandCsv(fs.readFileSync(csvPath, "utf8"));
    demandMap = parsed.byKeyword;
    demandSource = parsed.sourceKind;
  } else if (fs.existsSync(cachedFetchPath)) {
    const raw = JSON.parse(fs.readFileSync(cachedFetchPath, "utf8"));
    demandMap = new Map(Object.entries(raw).map(([k, v]) => [clean(k), Number(v) || 0]));
    demandSource = "dataforseo";
  }

  const tam = buildTam({ brand, questions, demandMap, demandSource, auditResults });

  if (isPlan) {
    console.log(`Entity reduction plan for ${tam.brand} (${tam.questionEntityMap.length} questions -> ${tam.entities.length} market entities):`);
    for (const q of tam.questionEntityMap) {
      console.log(`  [${q.id}] "${q.text}" -> "${q.entity}"${q.branded ? " (branded, excluded from market TAM)" : ""}`);
    }
    for (const m of tam.mergedSubtopics) {
      console.log(`  [dedupe] "${m.droppedEntity}" merged into "${m.keptEntity}"`);
    }
    return 0;
  }

  const outJson = path.join(dir, "tam.json");
  const outMd = path.join(dir, "tam-report.md");
  fs.writeFileSync(outJson, JSON.stringify(tam, null, 2) + "\n");
  fs.writeFileSync(outMd, renderTamMarkdown(tam));
  console.log(`${tam.brand}: ${tam.entities.length} deduplicated market entities` + (tam.hasDemandData ? `, ~${fmt(tam.addressableMonthlySearches)} searches (${fmt(tam.missedMonthlySearches)} uncaptured)` : ""));
  console.log(`Wrote ${outJson} and ${outMd}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("tam.mjs")) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err?.message || String(err));
      process.exitCode = 1;
    },
  );
}
