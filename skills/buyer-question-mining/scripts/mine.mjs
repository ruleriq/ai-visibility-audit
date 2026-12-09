#!/usr/bin/env node
// Buyer-question mining. Zero dependencies, Node 20.6+, no network, no AI model. Runs on your machine.
//
//   node mine.mjs ./transcripts [more files or folders] [--brand Acme] [--our-terms "AEO,GEO"] [--top 25]
//                 [--json] [--questions-out questions.txt]
//
// Reads call transcripts, support tickets, Reddit or forum threads (.txt .md .vtt .srt .csv .json), pulls out
// the questions people asked, merges near-duplicates, ranks them by how many separate documents asked them,
// tags the intent (best-X, X vs Y, alternatives, pricing...), and compares the customers' words with yours.

import fs from "node:fs";
import path from "node:path";

const EXTENSIONS = new Set([".txt", ".md", ".vtt", ".srt", ".csv", ".json"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const STOP = new Set(
  "a an and are as at be but by can could do does for from had has have how i if in is it its me my of on or our so some that the their them then there these they this to us was we were what when where which who why will with would you your should about into than too very just also any been being get got".split(" "),
);

const STARTERS = /^(how|what|which|who|where|why|when|can|could|does|do|did|is|are|should|will|would|anyone|any recommendations?|looking for|need a|need an|recommend|alternatives? to|best way)\b/i;
const NO_MARK_STARTERS = /^(looking for|anyone know|any recommendations?|recommend|need a|need an|alternatives? to|wondering (if|whether|how))\b/i;

export const INTENTS = [
  ["alternatives", /\b(alternatives?|instead of|replace|replacing|switch(ing)? from|migrate from)\b/i],
  ["versus", /\b(vs\.?|versus|compared to|compare|difference between|better than)\b/i],
  ["best-x", /\b(best|top|recommend(ed|ations?)?|leading|good)\b/i],
  ["pricing", /\b(pric(e|es|ing)|cost|how much|cheap|cheaper|free|plans?|budget|afford\w*|per month)\b/i],
  ["integration", /\b(integrat\w*|connect|work(s)? with|plugin|api|zapier|webhook|sso)\b/i],
  ["how-to", /^(how (do|to|can|should)|what'?s the (best )?way)\b/i],
];

const PERSONAS = /\b(agency|agencies|startup|enterprise|small business|smb|freelanc\w+|solo|founder|developer|engineer|marketer|ecommerce|e-commerce|b2b|b2c|saas|nonprofit|consultant|in-house|team of \d+)\b/i;
const BUDGET = /(\$\s?\d[\d,]*|€\s?\d|£\s?\d|\bunder \d|\bbudget\b|\bcheap(er|est)?\b|\baffordable\b|\bfree\b|\bper (month|seat|user)\b)/i;
const COUNTRY = /\b(in|for|from) (the )?(uk|u\.k\.|usa|us|u\.s\.|canada|australia|germany|france|spain|italy|india|brazil|mexico|japan|singapore|netherlands|ireland|europe|eu|latam|apac|emea|dach|nordics)\b/i;

const redact = (text) =>
  text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[number]");

function listFiles(target, out = []) {
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target).sort()) {
      if (name.startsWith(".") || name === "node_modules") continue;
      listFiles(path.join(target, name), out);
    }
  } else if (EXTENSIONS.has(path.extname(target).toLowerCase()) && stat.size <= MAX_FILE_BYTES) {
    out.push(target);
  }
  return out;
}

function jsonStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => jsonStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => jsonStrings(v, out));
  return out;
}

/** Turn one file's bytes into plain text. Subtitle timestamps and cue numbers are dropped. */
export function toText(file, raw) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".json") {
    try {
      return jsonStrings(JSON.parse(raw)).join("\n");
    } catch {
      return raw;
    }
  }
  if (ext === ".csv") return raw.replace(/","|",\s*"|,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, "\n").replace(/"/g, "");
  if (ext === ".vtt" || ext === ".srt") {
    return raw
      .split(/\r?\n/)
      .filter((line) => !/^\s*(\d+|WEBVTT.*|\d{1,2}:\d{2}.*-->.*)\s*$/.test(line))
      .join("\n");
  }
  return raw;
}

export function splitSentences(text) {
  return text
    .replace(/\r/g, "")
    .split(/(?<=[?.!])\s+|\n+/)
    .map((s) => s.replace(/^[\s>*#\-–•\d.)]+/, "").replace(/^\w[\w .'-]{0,30}:\s+(?=[A-Za-z])/, "").trim())
    .filter(Boolean);
}

export function isQuestion(sentence) {
  const words = sentence.split(/\s+/).length;
  if (words < 4 || words > 40) return false;
  if (sentence.endsWith("?")) return STARTERS.test(sentence) || words >= 5;
  return NO_MARK_STARTERS.test(sentence);
}

export function tokens(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function intentsOf(text) {
  return INTENTS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

export function cuesOf(text) {
  const cues = [];
  const persona = text.match(PERSONAS);
  if (persona) cues.push(`persona:${persona[0].toLowerCase()}`);
  if (BUDGET.test(text)) cues.push("budget");
  const country = text.match(COUNTRY);
  if (country) cues.push(`country:${country[3].toLowerCase()}`);
  return cues;
}

/** Extract, merge and rank. `docs` is [{ name, text }]. */
export function mine(docs, { brand = "", ourTerms = [], top = 25 } = {}) {
  const found = [];
  for (const doc of docs) {
    for (const sentence of splitSentences(doc.text)) {
      if (isQuestion(sentence)) found.push({ doc: doc.name, text: redact(sentence.replace(/\s+/g, " ")) });
    }
  }
  const clusters = [];
  for (const q of found.sort((a, b) => a.text.length - b.text.length)) {
    const set = new Set(tokens(q.text));
    if (!set.size) continue;
    let home = clusters.find((c) => jaccard(set, c.tokens) >= 0.55);
    if (!home) {
      home = { tokens: set, forms: new Map(), docs: new Set(), count: 0 };
      clusters.push(home);
    }
    home.forms.set(q.text, (home.forms.get(q.text) ?? 0) + 1);
    home.docs.add(q.doc);
    home.count += 1;
  }
  const brandRe = brand ? new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") : null;
  const ranked = clusters
    .map((c) => {
      const [text] = [...c.forms.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
      return {
        question: text,
        documents: c.docs.size,
        mentions: c.count,
        intents: intentsOf(text),
        cues: cuesOf(text),
        branded: brandRe ? brandRe.test(text) : false,
      };
    })
    .sort((a, b) => b.documents - a.documents || b.mentions - a.mentions || a.question.localeCompare(b.question));

  const discovery = ranked.filter((q) => !q.branded);
  const branded = ranked.filter((q) => q.branded);

  // Vocabulary: the customers' words against yours.
  const customerWords = new Map();
  for (const q of found) for (const t of new Set(tokens(q.text))) customerWords.set(t, (customerWords.get(t) ?? 0) + 1);
  const fullText = docs.map((d) => d.text.toLowerCase()).join("\n");
  const ours = ourTerms.map((term) => {
    const re = new RegExp(`\\b${term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    const hits = (fullText.match(re) ?? []).length;
    return { term, customerMentions: hits, verdict: hits === 0 ? "customers never used this word" : hits < 3 ? "rarely used by customers" : "customers use it" };
  });
  const ourSet = new Set(ourTerms.flatMap((t) => tokens(t)));
  const theirWords = [...customerWords.entries()]
    .filter(([word, n]) => n >= 2 && !ourSet.has(word) && !(brand && word === brand.toLowerCase()))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([word, questions]) => ({ word, questions }));

  return {
    documents: docs.length,
    questionsFound: found.length,
    distinctQuestions: ranked.length,
    discovery: discovery.slice(0, top),
    branded: branded.slice(0, top),
    ourTerms: ours,
    customerWords: theirWords,
    limits: [
      docs.length < 20 ? `Only ${docs.length} document(s). Rankings are shaky below about 20 conversations.` : null,
      "Questions come from sentence patterns, not understanding. Read the list before using it.",
      "Counts say how many separate conversations asked, not how many buyers exist.",
    ].filter(Boolean),
  };
}

export function renderMarkdown(r) {
  const lines = [`# Buyer questions mined from ${r.documents} document(s)`, "", `${r.questionsFound} questions found, ${r.distinctQuestions} distinct after merging.`, ""];
  lines.push("## Discovery questions (no brand name)", "", "| # | Question | Docs | Intent | Cues |", "|---|---|---|---|---|");
  r.discovery.forEach((q, i) => lines.push(`| ${i + 1} | ${q.question.replace(/\|/g, "/")} | ${q.documents} | ${q.intents.join(", ") || "-"} | ${q.cues.join(", ") || "-"} |`));
  if (r.branded.length) {
    lines.push("", "## Branded questions (keep out of the discovery score)", "");
    r.branded.forEach((q) => lines.push(`- ${q.question} (${q.documents} docs)`));
  }
  if (r.ourTerms.length) {
    lines.push("", "## Your words vs theirs", "");
    r.ourTerms.forEach((t) => lines.push(`- "${t.term}": ${t.verdict} (${t.customerMentions} mentions)`));
  }
  if (r.customerWords.length) lines.push("", `Words customers repeat in their questions: ${r.customerWords.map((w) => `${w.word} (${w.questions})`).join(", ")}.`);
  lines.push("", "## Limits", "", ...r.limits.map((l) => `- ${l}`));
  return lines.join("\n");
}

export function main(argv = process.argv.slice(2)) {
  const paths = [];
  const opts = { brand: "", ourTerms: [], top: 25, json: false, out: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--brand") opts.brand = argv[++i] ?? "";
    else if (a === "--our-terms") opts.ourTerms = String(argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--top") opts.top = Math.max(1, Number(argv[++i]) || 25);
    else if (a === "--questions-out") opts.out = argv[++i] ?? "";
    else if (a === "--json") opts.json = true;
    else if (a.startsWith("--")) throw new Error(`Unknown option ${a}.`);
    else paths.push(a);
  }
  if (!paths.length) throw new Error("Give at least one file or folder of transcripts, tickets or threads.");
  const files = paths.flatMap((p) => listFiles(p));
  if (!files.length) throw new Error("No .txt .md .vtt .srt .csv or .json files found.");
  const docs = files.map((f) => ({ name: f, text: toText(f, fs.readFileSync(f, "utf8")) }));
  const result = mine(docs, opts);
  if (opts.out) fs.writeFileSync(opts.out, result.discovery.map((q) => q.question).join("\n") + "\n");
  return opts.json ? JSON.stringify(result, null, 2) : renderMarkdown(result);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(main());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
