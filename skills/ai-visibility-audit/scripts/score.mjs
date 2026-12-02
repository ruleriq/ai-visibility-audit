#!/usr/bin/env node
// Scores an AI visibility audit folder. Zero dependencies, Node 18+.
//
//   node score.mjs <audit-dir> [--answers <dir>] [--out <file>]
//
// Reads <audit-dir>/brand.json, <audit-dir>/questions.json and every answer file under <audit-dir>/answers
// (or --answers): answers/<engine>/<questionId>-r<run>.md, e.g. answers/claude/q03-r2.md. Writes results JSON
// (default <audit-dir>/results.json, or results-<answers dir name>.json for --answers) and prints a summary.
//
// It finds names and links; it does not judge tone. "Named" means the answer names the brand. Every rate comes
// with a 90% Wilson interval, because answers change from run to run and a handful of runs is a small sample.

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

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameRe = (names) =>
  names.filter(Boolean).length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.filter(Boolean).map(esc).join("|")})(?![\\p{L}\\p{N}])`, "iu")
    : null;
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

/** Does the answer name this brand, skipping sentences about a different company with the same name? */
export function names(text, brandNames, notConfusedWith = []) {
  const re = nameRe(brandNames);
  if (!re) return false;
  const avoid = notConfusedWith.flatMap((c) => [...(c.terms || []), c.domain].filter(Boolean)).map((t) => t.toLowerCase());
  return sentences(text).some((s) => re.test(s) && !avoid.some((t) => s.toLowerCase().includes(t)));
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
    .filter(([name, c]) => names(text, [name, ...(typeof c === "object" ? c.aliases || [] : [])]))
    .map(([name]) => name);
  return {
    named: names(text, [brand.brand, ...(brand.aliases || [])], brand.not_confused_with || []),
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
  const scored = answers.filter((a) => byId.get(a.questionId).branded !== true);
  const rate = (xs) => ({ named: xs.filter((a) => a.named).length, answers: xs.length, ...wilson(xs.filter((a) => a.named).length, xs.length) });
  const byEngine = Object.fromEntries(engines.map((e) => [e, rate(scored.filter((a) => a.engine === e))]));
  const byWords = Object.fromEntries(
    ["category", "buyer"].map((w) => [w, rate(scored.filter((a) => (byId.get(a.questionId).words || "category") === w))]),
  );
  const sov = {};
  for (const a of scored) for (const name of a.competitors) sov[name] = (sov[name] || 0) + 1;
  sov[brand.brand] = scored.filter((a) => a.named).length;
  const cellList = [...cells.values()].map((c) => ({ ...c, reason: byId.get(c.questionId).branded ? null : lossReason(c) }));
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
    byEngine,
    byWords,
    mentionsByBrand: Object.fromEntries(Object.entries(sov).sort((a, b) => b[1] - a[1])),
    whyYouLost: reasons,
    cells: cellList,
    citedDomains: Object.fromEntries(Object.entries(domains).sort((a, b) => b[1] - a[1]).slice(0, 30)),
    answers,
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const range = (r) => (r.answers ? `${r.named}/${r.answers} (${pct(r.rate)}, likely ${pct(r.low)}–${pct(r.high)})` : "no answers");

function main(argv) {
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
  console.log(`${r.brand}: named in ${range(r.overall)} of the scored answers`);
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
