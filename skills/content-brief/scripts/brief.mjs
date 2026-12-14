#!/usr/bin/env node
// Builds a structured content brief for one question the brand lost. Zero dependencies, Node 20.6+. No network,
// no AI model, and it writes no prose: the user or their agent writes the page. Nothing is published.
//
//   node brief.mjs <audit-dir> --question q04 [--sources sources.json] [--wrong-facts facts.json] [--json] [--write]
//
// Inputs: <audit-dir>/brand.json, questions.json, results.json (from score.mjs). Optional: the output of the RulerIQ
// ruleriq_get_sources tool (for search fan-outs) and a wrong-facts file: [{ "claim": "...", "correct": "...", "source": "https://..." }].

import fs from "node:fs";
import path from "node:path";

const hostOf = (value) => {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function findQuestion(questions, ref) {
  const want = String(ref || "").trim();
  const byId = questions.find((q) => q.id === want);
  if (byId) return byId;
  const lower = want.toLowerCase();
  const byText = questions.filter((q) => String(q.text).toLowerCase().includes(lower));
  if (byText.length === 1) return byText[0];
  throw new Error(byText.length ? `"${want}" matches ${byText.length} questions; use the id.` : `No question with id or text "${want}".`);
}

/** What the engines said for this one question, from results.json answers. */
export function summarizeAnswers(results, questionId, brand) {
  const own = hostOf(`https://${String(brand.domain || "").replace(/^https?:\/\//, "")}`);
  const answers = (results.answers || []).filter((a) => a.questionId === questionId);
  const comp = new Map();
  const urls = new Map();
  const engines = new Set();
  let named = 0;
  for (const a of answers) {
    engines.add(a.engine);
    if (a.named) named++;
    for (const c of a.competitors || []) comp.set(c, (comp.get(c) || 0) + 1);
    for (const u of a.urls || []) {
      const key = u.replace(/#.*$/, "").replace(/\/+$/, "");
      const e = urls.get(key) || { url: key, citations: 0, engines: new Set(), own: !!own && (hostOf(key) === own || hostOf(key).endsWith(`.${own}`)) };
      e.citations++;
      e.engines.add(a.engine);
      urls.set(key, e);
    }
  }
  return {
    answers: answers.length,
    named,
    engines: [...engines].sort(),
    competitors: [...comp.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => ({ name, answers: n })),
    citedPages: [...urls.values()]
      .sort((a, b) => b.engines.size - a.engines.size || b.citations - a.citations || a.url.localeCompare(b.url))
      .map((u) => ({ url: u.url, citations: u.citations, engines: [...u.engines].sort(), own: u.own })),
  };
}

export function fanoutsFrom(sourcesJson, limit = 8) {
  const s = sourcesJson?.summary ?? sourcesJson?.structuredContent?.summary ?? sourcesJson;
  const list = Array.isArray(s?.fanouts) ? s.fanouts : [];
  return list
    .filter((f) => f && typeof f.query === "string")
    .slice(0, limit)
    .map((f) => ({ query: f.query, engines: f.engines || [], namedRate: typeof f.namedRate === "number" ? f.namedRate : null }));
}

export function checkWrongFacts(list) {
  if (!Array.isArray(list)) throw new Error("The wrong-facts file must be a JSON array.");
  return list.map((f, i) => {
    if (!f || typeof f.claim !== "string" || typeof f.correct !== "string") throw new Error(`Wrong fact ${i + 1} needs "claim" and "correct".`);
    return { claim: f.claim, correct: f.correct, source: typeof f.source === "string" ? f.source : null };
  });
}

/** The outline. Headings and slots only; every [bracket] is for the writer to fill from a real source. */
export function buildBrief({ brand, question, summary, fanouts = [], wrongFacts = [] }) {
  const competitors = summary.competitors.map((c) => c.name);
  const ownPages = summary.citedPages.filter((p) => p.own);
  const outside = summary.citedPages.filter((p) => !p.own).slice(0, 8);
  const sections = [
    { heading: question.text, role: "H1 and the page title", body: [`Direct answer in the first two sentences, in plain words, naming ${brand.brand}, the category and who it is for. [ANSWER]`] },
    ...fanouts.map((f) => ({ heading: f.query, role: "H2 from a search the engines ran", body: ["Two or three sentences that answer this alone. [ANSWER]"] })),
  ];
  if (competitors.length) {
    sections.push({
      heading: `${brand.brand} compared with ${competitors.slice(0, 4).join(", ")}`,
      role: "Comparison table: one row per option the engines named",
      body: [`Columns the buyer decides on (price, limits, who it suits). One row for ${brand.brand} and one per option named. Each cell comes from that product's own page, with a link and a date. Say when another option fits better. [TABLE]`],
    });
  }
  if (wrongFacts.length) {
    sections.push({ heading: "Facts to state correctly", role: "Plain statements that replace what the engines got wrong", body: wrongFacts.map((f) => `Say: ${f.correct}${f.source ? ` (source: ${f.source})` : " [ADD SOURCE]"}`) });
  }
  sections.push({ heading: "Frequently asked questions", role: "FAQ block, text identical to the FAQPage JSON-LD", body: ["Three to five short questions with direct answers. [FAQ]"] });
  return {
    brand: brand.brand,
    question: { id: question.id, text: question.text },
    evidence: {
      answers: summary.answers,
      namedBrand: summary.named,
      engines: summary.engines,
      competitorsNamed: summary.competitors,
    },
    sections,
    learnFrom: outside.map((p) => ({ url: p.url, engines: p.engines, citations: p.citations })),
    updateFirst: ownPages.map((p) => ({ url: p.url, note: "Already cited and the brand was still not named: make its first lines answer the question." })),
    wrongFacts,
    structuredData: ["FAQPage JSON-LD matching the visible FAQ text exactly", `Organization or Product JSON-LD for ${brand.brand} if the site lacks it`],
    checklist: [
      "Every fact matches the live site and cites a source. No invented numbers, customers or awards.",
      "A quote only if it is real and attributed; otherwise leave [QUOTE: needs a real source].",
      "Date anything that changes (prices, comparisons).",
      "Honest where a competitor is the better choice.",
    ],
    limits: [
      summary.answers ? `Based on ${summary.answers} answer(s) on ${summary.engines.join(", ") || "no engines"}. A small sample.` : "No answers for this question yet. Run the audit first.",
      "The outline shows what engines read and said. It does not promise the page will be cited or that the brand will be named.",
      "Nothing is published. The user reviews and publishes.",
    ],
  };
}

export function renderMarkdown(b) {
  const L = [`# Content brief: ${b.question.text}`, "", `Brand: ${b.brand}. Question id: ${b.question.id}.`, "", "## Evidence", "", `- Named in ${b.evidence.namedBrand} of ${b.evidence.answers} answer(s) (${b.evidence.engines.join(", ") || "none"}).`, `- Competitors named: ${b.evidence.competitorsNamed.map((c) => `${c.name} (${c.answers})`).join(", ") || "none"}.`, "", "## Outline", ""];
  for (const s of b.sections) {
    L.push(`### ${s.heading}`, `_${s.role}_`, "");
    for (const line of s.body) L.push(`- ${line}`);
    L.push("");
  }
  if (b.updateFirst.length) L.push("## Update first (your pages already cited)", "", ...b.updateFirst.map((p) => `- ${p.url}: ${p.note}`), "");
  if (b.learnFrom.length) L.push("## Pages the engines cited (read, do not copy)", "", ...b.learnFrom.map((p) => `- ${p.url} (${p.engines.join(", ")}, ${p.citations}x)`), "");
  if (b.wrongFacts.length) L.push("## Wrong facts to correct", "", ...b.wrongFacts.map((f) => `- Engines said: ${f.claim}. Correct: ${f.correct}.`), "");
  L.push("## Structured data", "", ...b.structuredData.map((s) => `- ${s}`), "", "## Checklist", "", ...b.checklist.map((s) => `- ${s}`), "", "## Limits", "", ...b.limits.map((s) => `- ${s}`), "");
  return L.join("\n");
}

export function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const dir = argv[0];
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  if (!dir || dir === "--help" || !flag("--question")) {
    io.stderr.write("Usage: node brief.mjs <audit-dir> --question <id or text> [--sources sources.json] [--wrong-facts facts.json] [--json] [--write]\n");
    return dir === "--help" ? 0 : 1;
  }
  try {
    const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
    const brand = read(path.join(dir, "brand.json"));
    const question = findQuestion(read(path.join(dir, "questions.json")), flag("--question"));
    const resultsFile = path.join(dir, "results.json");
    const results = fs.existsSync(resultsFile) ? read(resultsFile) : { answers: [] };
    const brief = buildBrief({
      brand,
      question,
      summary: summarizeAnswers(results, question.id, brand),
      fanouts: flag("--sources") ? fanoutsFrom(read(flag("--sources"))) : [],
      wrongFacts: flag("--wrong-facts") ? checkWrongFacts(read(flag("--wrong-facts"))) : [],
    });
    const out = argv.includes("--json") ? JSON.stringify(brief, null, 2) + "\n" : renderMarkdown(brief);
    if (argv.includes("--write")) {
      const file = path.join(dir, "briefs", `${question.id}.${argv.includes("--json") ? "json" : "md"}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, out);
      io.stdout.write(`Wrote ${file}\n`);
    } else io.stdout.write(out);
    return 0;
  } catch (err) {
    io.stderr.write(`${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("brief.mjs")) {
  process.exitCode = main(process.argv.slice(2));
}
