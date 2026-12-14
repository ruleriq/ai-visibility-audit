#!/usr/bin/env node
// Scores an AI visibility audit folder. Zero dependencies, Node 18+.
//
//   node score.mjs <audit-dir> [--answers <dir>] [--out <file>]
//   node score.mjs <audit-dir> --snippets [--answers <dir>]    (5 counted and 5 uncounted answers, to check the matcher)
//   node score.mjs --compare <old-results.json> <new-results.json> [--json]
//
// Reads <audit-dir>/brand.json, <audit-dir>/questions.json and every answer file under <audit-dir>/answers
// (or --answers): answers/<engine>/<questionId>-r<run>.md, e.g. answers/claude/q03-r2.md. Writes results JSON
// (default <audit-dir>/results.json, or results-<answers dir name>.json for --answers) and prints a summary.
//
// It finds names and links; it does not judge tone. "Named" means the answer names the brand (yes or no per answer;
// the hosted RulerIQ Score also weights by position, so this rate is not that Score). Questions that name the brand
// (branded ones and "<brand> vs <competitor>") are left out of every rate, as in the hosted scan. Every rate comes
// with a 90% range from the same two-level bootstrap the hosted Score uses: resample question x engine cells, then
// runs within each cell, because the runs of one question are closely related, not independent answers.

import fs from "node:fs";
import path from "node:path";

const Z90 = 1.6449;

export function wilson(k, n, z = Z90) {
  if (n <= 0) return { rate: 0, low: 0, high: 0 };
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { rate: p, low: Math.max(0, c - h), high: Math.min(1, c + h) };
}

// Brand names that are also ordinary words (copied from packages/engine/src/parse/commonWords.ts, D80). A plain
// match counts "a linear process" as a mention of Linear, so these names must be capitalised and read as a name.
// brand.json can set "ambiguous": true or false to override, and "exclude_phrases" for phrases that never count.
export const COMMON_WORDS = new Set(`
able access act action active ad adapt affinity agent air alert align alloy amber anchor angle answer anvil apex
apollo apple arc arch archer area arena argo armor arrow art ascend ash aspect asana atlas atom attic audience aura
autumn avenue axis badge balance ball bamboo banner bark base basecamp basin batch beacon beam bear beat bee bell
benchmark berry beyond birch bird bit blade blaze blend bliss block bloom blossom blue bold bolt bond boost border
bounce box brain branch brand brave breeze brick bridge bright brook brush bubble buffer build bullet bundle buzz
cabin cable cactus cadence cal call calm camp canary candle canopy canvas canyon capital capsule captain card cargo
carrot cascade castle catalyst cedar center chain chalk channel chapter charge chart chase check cherry chess chorus
circle citadel city clarity clay clean clear clever cliff climb clip clock close cloud clover coach coast cobalt coda
code coin comet command common compass concept condor cone copper coral core corner cosmos cotton council counter
course cove craft crane crate crest crew crisp crown crumb crystal cube current curve cycle dash data dawn deck delta
den depth desk detail dial diamond digest direct dock dot draft dragon drift drive drop drum dune dust eagle earth
echo edge element elevate ember emerald engine envoy epic equal escape essence ether even ever evolve exact expand
fable fabric falcon fathom feather fern field figure filter finch fire firm flag flame flash fleet flint flip float
flock flow flower fluent flux focus folk forest forge form fort forward fossil fountain fox frame free fresh front
frost fuel fuse galaxy gallery gamma garden gate gather gauge gem genius giant glacier glass glide globe glow gold
gong grace grain graph grass gravity green grid grove grow guard guide gusto habit halo harbor harmony harvest haven
hawk heap heart hearth height helix helm herald hero hex hey highlight hint hive hollow honey hook hope horizon host
hub hue humble hunt icon idea ignite impact index indigo infinity ink insight instinct intent iris iron island ivy
jade jet jewel journey joy jump jungle juniper keen kernel key kin kind kite knack knot lab ladder lake lamp lance
land lane lantern lark laser latch lattice launch layer leaf lean ledger legacy lemon lens level lever liberty lift
light lily lime linear link lion lit loft logic loom loop lotus lucid lumen luna lunar lux lynx magic magnet main
maple marble margin mark market marvel mason matrix meadow medium mercury merge mesa mesh meteor method metric
metro mill mind mint mirror mission mode module moment monday monarch moon mosaic moss motion motive mountain
muse nest net network neural nexus nimble noble node nomad north notion nova nucleus oak oasis ocean octave olive
omega onyx open optic oracle orbit orchard origin otter outline outreach outpost owl pace pact page palette palm
panda panel paper parade parallel park pass patch path peak pearl pebble pepper pilot pine pioneer pipe pitch pivot
pixel place plaid plain plan planet plaza plum pocket point polar pond portal post prairie prime prism probe prompt
pulse pulsar pure quartz quest quick quill quiet radar radiant rain ramp range rapid raven ray reach realm record
reef relay remote render resolve retool ridge ring ripple rise river road robin rock rocket root rose route ruby
rush sage sail salt sand scale scout seed segment sentry sequence shape share shell shield shift shortcut signal
silk silver simple sketch sky slack slate smart smooth snap snow solid solo sonic source spark spectrum sphere
spice spire splash spoke spot spring sprout square stack stage star stash steady steel stem step sterling stone
storm story stream stride stripe studio summit sun surge swift sync tablet tact tally tango target teal tempo
terra thread thrive tide tiger timber token tone tool topaz torch tower trace track trail trellis trend tribe
trident true trust tulip tune turbo twin unity upward urban valley vantage vault vector velvet venture verse vertex
vibe view vine vision vista vital vivid volt voyage wave wealth weave whale wheel willow wind wing wise wolf wonder
wood work yarn yield zen zenith zero zest zone zoom
`.split(/\s+/).filter(Boolean));

export function isAmbiguousName(name) {
  const n = String(name || "").trim();
  return /^[A-Za-z]+$/.test(n) && COMMON_WORDS.has(n.toLowerCase());
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Same word boundaries as the hosted matcher (mentions.ts): a name touching a letter, digit, underscore or hyphen is part of a longer word.
const boundary = (body, flags) => new RegExp(`(?<![\\w-])(?:${body})(?![\\w-])`, flags);

// Verbs that, right after a sentence-initial name, mark it as a product ("Linear is a…"). Mirrors mentions.ts.
const PRODUCT_VERB =
  /^\s*(?:is (?:a|an|the|one|best|great|good|popular|known|built|designed|used|ideal|free|focused|aimed)\b|offers\b|provides\b|lets\b|helps\b|has (?:a|an)\b|integrates\b|supports\b|starts at\b|costs\b|charges\b|includes\b|stands out\b|excels\b)/i;

/** Whether a capitalised ordinary-word name at [i, i+len) reads as the brand (same rules as the hosted mentions.ts). */
function readsAsEntity(text, i, len, name, context) {
  const before = text.slice(Math.max(0, i - 12), i);
  const after = text.slice(i + len, i + len + 60);
  if (/^ [A-Z][a-z]+/.test(after) && !/^ (?:and|or|vs|is|has|for|in|with|by|at|to)\b/i.test(after)) return false;
  const formatted =
    /(\*\*|__|\[|`|#\s*)$/.test(before) ||
    /(^|\n)\s*(?:[-*+]|\d+[.)])\s*(?:\*\*)?$/.test(before) ||
    /^(?:\*\*|__)?\s*(?:[—–:(]|-\s|\])/.test(after) ||
    /^['’]s\b/.test(after);
  if (formatted) return true;
  const sentenceStart = i === 0 || /(^|[.!?]\s+|\n\s*)$/.test(before);
  if (!sentenceStart) return true;
  if (PRODUCT_VERB.test(after)) return true;
  const end = text.slice(i).search(/[.!?](\s|$)|\n/);
  const sentence = text.slice(i, end === -1 ? undefined : i + end + 1);
  return context.some((c) => c && c.toLowerCase() !== name.toLowerCase() && boundary(esc(c), "iu").test(sentence));
}

/**
 * Index of the first mention of any of the names (or of `domain`, which always counts), or -1. Ordinary-word names
 * count only when used as a name. A match inside an excluded phrase, or in a sentence containing one of `avoid`
 * (a different company with the same name), does not count. Same rules as the hosted firstMention (mentions.ts).
 */
export function firstMentionIndex(text, names, { ambiguous, excludePhrases = [], context = [], domain, avoid = [] } = {}) {
  const inExcluded = (i, len) =>
    excludePhrases.some((p) => p && [...text.matchAll(new RegExp(esc(p.trim()), "gi"))].some((m) => m.index <= i && i + len <= m.index + m[0].length));
  const avoided = (i) => {
    if (!avoid.length) return false;
    const start = Math.max(text.lastIndexOf("\n", i - 1), ...[". ", "! ", "? "].map((p) => text.lastIndexOf(p, i - 1))) + 1;
    const rest = text.slice(i).search(/[.!?](\s|$)|\n/);
    const sentence = text.slice(start, rest === -1 ? undefined : i + rest + 1).toLowerCase();
    return avoid.some((t) => sentence.includes(t));
  };
  let best = -1;
  const take = (i) => {
    if (i >= 0 && (best === -1 || i < best)) best = i;
  };
  const first = (re, ok = () => true) => {
    for (const m of text.matchAll(re)) if (!inExcluded(m.index, m[0].length) && !avoided(m.index) && ok(m.index, m[0].length)) return m.index;
    return -1;
  };
  if (domain) take(first(boundary(esc(domain), "giu")));
  for (const n of names.filter(Boolean)) {
    const amb = ambiguous ?? isAmbiguousName(n);
    const cased = amb && !/[A-Z]/.test(n) ? n[0].toUpperCase() + n.slice(1) : n;
    take(first(boundary(esc(cased), amb ? "gu" : "giu"), amb ? (i, len) => readsAsEntity(text, i, len, n, context) : undefined));
  }
  return best;
}

/** Does this text mention any of the names? Ordinary-word names count only when used as a name. */
function mentions(text, names, opts = {}) {
  return firstMentionIndex(text, names, opts) >= 0;
}
const hostOf = (domain) =>
  String(domain || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];

export function urlsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/https?:\/\/[^\s)<>\]"'`]+/g)) out.add(m[0].replace(/[.,;:!?]+$/, ""));
  return [...out];
}

function sentences(text) {
  return text.split(/(?<=[.!?])\s+|\n+/);
}

/**
 * Does the answer name this brand, skipping sentences about a different company with the same name? `opts` takes
 * ambiguous (override the ordinary-word check), excludePhrases and context (other brand or category words).
 */
export function names(text, brandNames, notConfusedWith = [], opts = {}) {
  if (!brandNames.filter(Boolean).length) return false;
  const avoid = notConfusedWith.flatMap((c) => [...(c.terms || []), c.domain].filter(Boolean)).map((t) => t.toLowerCase());
  return sentences(text).some((s) => mentions(s, brandNames, opts) && !avoid.some((t) => s.toLowerCase().includes(t)));
}

export const brandOpts = (brand) => ({
  ambiguous: typeof brand.ambiguous === "boolean" ? brand.ambiguous : undefined,
  excludePhrases: brand.exclude_phrases || [],
  context: [brand.category, ...Object.keys(brand.competitors || {})].filter(Boolean),
});

/** True when a question names the brand; such questions say nothing about whether engines bring the brand up. */
export function questionNamesBrand(question, brand) {
  if (question.branded === true) return true;
  return names(question.text || "", [brand.brand, ...(brand.aliases || [])], [], { ...brandOpts(brand), ambiguous: false })
    || (brand.domain ? String(question.text || "").toLowerCase().includes(hostOf(brand.domain)) : false);
}

export function scoreAnswer(text, brand) {
  const own = hostOf(brand.domain);
  const urls = urlsIn(text);
  const citesOwn = urls.some((u) => {
    try {
      const h = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
      return h === own || h.endsWith(`.${own}`);
    } catch {
      return false;
    }
  });
  const competitors = Object.entries(brand.competitors || {})
    .filter(([name, c]) =>
      names(text, [name, ...(typeof c === "object" ? c.aliases || [] : [])], [], {
        ambiguous: typeof c === "object" && typeof c.ambiguous === "boolean" ? c.ambiguous : undefined,
        context: [brand.brand, brand.category].filter(Boolean),
      }),
    )
    .map(([name]) => name);
  return {
    named: names(text, [brand.brand, ...(brand.aliases || [])], brand.not_confused_with || [], brandOpts(brand)),
    citesOwn,
    competitors,
    urls,
  };
}

/** One label per question x engine the brand was never named on (same labels as RulerIQ's fix list). */
export function lossReason(cell) {
  if (cell.named > 0) return null;
  if (cell.citedOwn > 0) return "cited_not_named";
  if (Object.keys(cell.competitors).length > 0) return "competitors_named";
  return "open_ground";
}

export const REASON_LABEL = {
  cited_not_named: "Cited, not named",
  competitors_named: "Competitors named instead",
  open_ground: "Open ground",
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Named rate with a 90% range from a two-level bootstrap (the hosted Score's method, score.ts): resample
 * question x engine cells, then runs within each cell. The rate is the share of answers named. When every answer
 * agrees (all named or none), resampling has no spread, so the range falls back to a Wilson interval over the
 * number of cells, which treats each question x engine as one observation and stays honest about a small sample.
 */
export function clusteredRate(answers, { iterations = 2000, seed = 42, level = 0.9 } = {}) {
  const named = answers.filter((a) => a.named).length;
  const n = answers.length;
  if (!n) return { named: 0, answers: 0, rate: 0, low: 0, high: 0, cells: 0 };
  const byCell = new Map();
  for (const a of answers) {
    const k = `${a.questionId}|${a.engine}`;
    if (!byCell.has(k)) byCell.set(k, []);
    byCell.get(k).push(a.named ? 1 : 0);
  }
  const cells = [...byCell.values()];
  const rate = named / n;
  if (named === 0 || named === n) {
    const w = wilson(named === 0 ? 0 : cells.length, cells.length);
    return { named, answers: n, rate, low: w.low, high: w.high, cells: cells.length };
  }
  const r = rng(seed);
  const sims = [];
  for (let i = 0; i < iterations; i++) {
    let k = 0, m = 0;
    for (let j = 0; j < cells.length; j++) {
      const c = cells[Math.floor(r() * cells.length)];
      for (let t = 0; t < c.length; t++) k += c[Math.floor(r() * c.length)];
      m += c.length;
    }
    sims.push(k / m);
  }
  sims.sort((a, b) => a - b);
  return {
    named,
    answers: n,
    rate,
    low: Math.min(rate, quantile(sims, (1 - level) / 2)),
    high: Math.max(rate, quantile(sims, 1 - (1 - level) / 2)),
    cells: cells.length,
  };
}

export function scoreAudit(dir, answersDir = path.join(dir, "answers")) {
  const brand = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  const byId = new Map(questions.map((q) => [q.id, q]));
  const cells = new Map();
  const answers = [];
  const engines = fs.existsSync(answersDir)
    ? fs.readdirSync(answersDir).filter((e) => fs.statSync(path.join(answersDir, e)).isDirectory()).sort()
    : [];
  for (const engine of engines) {
    for (const file of fs.readdirSync(path.join(answersDir, engine)).sort()) {
      const m = file.match(/^(.+?)(?:-r(\d+))?\.md$/);
      if (!m || !byId.has(m[1])) continue;
      const q = byId.get(m[1]);
      const text = fs.readFileSync(path.join(answersDir, engine, file), "utf8");
      const s = scoreAnswer(text, brand);
      answers.push({ questionId: q.id, engine, run: Number(m[2] || 1), named: s.named, citesOwn: s.citesOwn, competitors: s.competitors, urls: s.urls });
      const key = `${q.id}|${engine}`;
      const c = cells.get(key) || { questionId: q.id, engine, runs: 0, named: 0, citedOwn: 0, competitors: {} };
      c.runs++;
      if (s.named) c.named++;
      if (s.citesOwn) c.citedOwn++;
      for (const name of s.competitors) c.competitors[name] = (c.competitors[name] || 0) + 1;
      cells.set(key, c);
    }
  }
  const excluded = new Set(questions.filter((q) => questionNamesBrand(q, brand)).map((q) => q.id));
  const scored = answers.filter((a) => !excluded.has(a.questionId));
  const rate = (xs) => clusteredRate(xs);
  const byEngine = Object.fromEntries(engines.map((e) => [e, rate(scored.filter((a) => a.engine === e))]));
  const byWords = Object.fromEntries(
    ["category", "buyer"].map((w) => [w, rate(scored.filter((a) => (byId.get(a.questionId).words || "category") === w))]),
  );
  const sov = {};
  for (const a of scored) for (const name of a.competitors) sov[name] = (sov[name] || 0) + 1;
  sov[brand.brand] = scored.filter((a) => a.named).length;
  const cellList = [...cells.values()].map((c) => ({ ...c, reason: excluded.has(c.questionId) ? null : lossReason(c) }));
  const reasons = { cited_not_named: 0, competitors_named: 0, open_ground: 0 };
  for (const c of cellList) if (c.reason) reasons[c.reason]++;
  const domains = {};
  for (const a of scored) for (const u of a.urls) {
    try {
      const h = new URL(u).hostname.replace(/^www\./, "");
      domains[h] = (domains[h] || 0) + 1;
    } catch {}
  }
  return {
    brand: brand.brand,
    answersDir: path.relative(dir, answersDir) || ".",
    overall: rate(scored),
    scoredQuestions: questions.length - excluded.size,
    excludedQuestions: [...excluded],
    byEngine,
    byWords,
    mentionsByBrand: Object.fromEntries(Object.entries(sov).sort((a, b) => b[1] - a[1])),
    whyYouLost: reasons,
    cells: cellList,
    citedDomains: Object.fromEntries(Object.entries(domains).sort((a, b) => b[1] - a[1]).slice(0, 30)),
    answers,
  };
}

/**
 * Up to `n` answers the scorer counted as naming the brand (with the sentence that matched) and up to `n` it did not
 * (with the first sentence that mentions the brand's first word, if any), so a person can eyeball the matcher.
 */
export function sampleSnippets(dir, answersDir = path.join(dir, "answers"), n = 5) {
  const brand = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf8"));
  const questions = JSON.parse(fs.readFileSync(path.join(dir, "questions.json"), "utf8"));
  const byId = new Map(questions.map((q) => [q.id, q]));
  const matched = [];
  const unmatched = [];
  const brandNames = [brand.brand, ...(brand.aliases || [])];
  const firstWord = String(brand.brand || "").split(/\s+/)[0].toLowerCase();
  const engines = fs.existsSync(answersDir) ? fs.readdirSync(answersDir).sort() : [];
  for (const engine of engines) {
    const edir = path.join(answersDir, engine);
    if (!fs.statSync(edir).isDirectory()) continue;
    for (const file of fs.readdirSync(edir).sort()) {
      const m = file.match(/^(.+?)(?:-r(\d+))?\.md$/);
      if (!m || !byId.has(m[1]) || questionNamesBrand(byId.get(m[1]), brand)) continue;
      const text = fs.readFileSync(path.join(edir, file), "utf8");
      const where = `${engine}/${file}`;
      if (scoreAnswer(text, brand).named) {
        if (matched.length < n) matched.push({ where, snippet: sentences(text).find((s) => names(s, brandNames, brand.not_confused_with || [], brandOpts(brand))) });
      } else if (unmatched.length < n) {
        const near = firstWord && sentences(text).find((s) => s.toLowerCase().includes(firstWord));
        unmatched.push({ where, snippet: near || null });
      }
    }
  }
  return { matched, unmatched };
}

const half = (r) => ((r.high - r.low) / 2) * 100;
const round1 = (x) => Math.round(x * 10) / 10;

function compareRate(a, b) {
  const delta = round1((b.rate - a.rate) * 100);
  const threshold = round1(Math.sqrt(half(a) ** 2 + half(b) ** 2));
  const verdict = Math.abs(delta) <= threshold ? "no real change" : delta > 0 ? "up" : "down";
  return { before: a, after: b, delta, threshold, verdict };
}

/**
 * Compare two results.json files with the same rule as the hosted Score (a move counts only when it is larger
 * than the two margins combined as the square root of the sum of squares), on the named rate computed above:
 * brand-naming questions already left out, the same clustered bootstrap range. It checks that the two runs are
 * comparable and says what differs; it cannot make a different question set or engine list comparable.
 */
export function compareResults(before, after) {
  const warnings = [];
  const sameSet = (x, y) => x.length === y.length && x.every((v) => y.includes(v));
  const qIds = (r) => [...new Set((r.answers || []).map((a) => a.questionId))].filter((id) => !(r.excludedQuestions || []).includes(id));
  if (!sameSet(qIds(before), qIds(after))) warnings.push("The scored question sets differ, so this is not like-for-like.");
  if (!sameSet(Object.keys(before.byEngine || {}), Object.keys(after.byEngine || {}))) warnings.push("The engines differ, so this is not like-for-like.");
  const engines = Object.keys(before.byEngine || {}).filter((e) => after.byEngine?.[e]);
  return {
    overall: compareRate(before.overall, after.overall),
    engines: Object.fromEntries(engines.map((e) => [e, compareRate(before.byEngine[e], after.byEngine[e])])),
    warnings,
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const range = (r) => (r.answers ? `${r.named}/${r.answers} (${pct(r.rate)}, likely ${pct(r.low)}–${pct(r.high)})` : "no answers");

function mainCompare(argv) {
  const files = argv.slice(argv.indexOf("--compare") + 1).filter((a) => !a.startsWith("--")).slice(0, 2);
  if (files.length !== 2) {
    console.error("Usage: node score.mjs --compare <old-results.json> <new-results.json> [--json]");
    return 1;
  }
  const [before, after] = files.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const c = compareResults(before, after);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(c, null, 2));
    return 0;
  }
  const line = (name, x) =>
    `${name}: ${range(x.before)} -> ${range(x.after)}; ${x.delta > 0 ? "+" : ""}${x.delta} points, margin ${x.threshold} points: ${x.verdict}`;
  console.log(line("Overall", c.overall));
  for (const [e, x] of Object.entries(c.engines)) console.log(line(`  ${e}`, x));
  for (const w of c.warnings) console.log(`Warning: ${w}`);
  console.log("A move counts only when it is larger than the two margins combined. Same questions, engines and way of asking, or the comparison means nothing.");
  return 0;
}

function mainSnippets(argv) {
  const dir = argv[0];
  const ai = argv.indexOf("--answers");
  const { matched, unmatched } = sampleSnippets(dir, ai === -1 ? undefined : path.resolve(argv[ai + 1]));
  const clip = (t) => (t ? t.replace(/\s+/g, " ").slice(0, 200) : "(no sentence near the brand's first word)");
  console.log("Counted as naming the brand:");
  for (const x of matched) console.log(`  ${x.where}: ${clip(x.snippet)}`);
  console.log("Not counted (sentence nearest the brand's first word, if any):");
  for (const x of unmatched) console.log(`  ${x.where}: ${clip(x.snippet)}`);
  console.log("If a counted line is about another company, or an uncounted line is clearly about the brand, fix brand.json (ambiguous, exclude_phrases, aliases, not_confused_with) and score again.");
  return 0;
}

function main(argv) {
  if (argv.includes("--snippets")) return mainSnippets(argv);
  if (argv.includes("--compare")) return mainCompare(argv);
  const dir = argv[0];
  if (!dir || dir === "--help") {
    console.log("Usage: node score.mjs <audit-dir> [--answers <dir>] [--out <file>]");
    return dir ? 0 : 1;
  }
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const answersDir = flag("--answers") ? path.resolve(flag("--answers")) : path.join(dir, "answers");
  const out = flag("--out") || (flag("--answers") ? path.join(dir, `results-${path.basename(answersDir)}.json`) : path.join(dir, "results.json"));
  const r = scoreAudit(dir, answersDir);
  fs.writeFileSync(out, JSON.stringify(r, null, 2) + "\n");
  console.log(`${r.brand}: named in ${range(r.overall)} of the scored answers (90% range; ${r.scoredQuestions} questions scored)`);
  if (r.excludedQuestions.length) console.log(`  Not scored, because the question names the brand: ${r.excludedQuestions.join(", ")}`);
  for (const [e, x] of Object.entries(r.byEngine)) console.log(`  ${e}: ${range(x)}`);
  console.log(`  category words: ${range(r.byWords.category)}`);
  console.log(`  buyer words:    ${range(r.byWords.buyer)}`);
  console.log("Why you lost (question x engine, never named):");
  for (const [k, n] of Object.entries(r.whyYouLost)) console.log(`  ${REASON_LABEL[k]}: ${n}`);
  console.log(`Names across answers: ${Object.entries(r.mentionsByBrand).map(([b, n]) => `${b} ${n}`).join(", ")}`);
  console.log(`Wrote ${out}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("score.mjs")) {
  process.exitCode = main(process.argv.slice(2));
}
