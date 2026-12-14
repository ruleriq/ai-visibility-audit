#!/usr/bin/env node
// Turns a changelog into FAQ entries, FAQPage JSON-LD, an llms.txt line and three questions to track.
// Zero dependencies, Node 20.6+. No network, no AI model. Every answer is built from the changelog's own words,
// so nothing is added that the release notes do not say.
//
//   node faq.mjs CHANGELOG.md --brand "Lumen Auth" [--category "authentication API"] [--url https://x.com/changelog]
//                [--latest 3] [--max 8] [--include-fixes] [--json]

import fs from "node:fs";

const KINDS = [
  [/^(add(ed|s)?|new|feat(ure)?|introduc(ed|es)?|launch(ed)?|support(ed|s)?)\b/i, "added"],
  [/^(remov(ed|es)?|drop(ped|s)?|delet(ed|es)?|deprecat(ed|es)?|sunset)\b/i, "removed"],
  [/^(chang(ed|es)?|updat(ed|es)?|improv(ed|es)?|renam(ed|es)?|increas(ed|es)?|reduc(ed|es)?|rais(ed|es)?|lower(ed|s)?|enhanc(ed|es)?)\b/i, "changed"],
  [/^(fix(ed|es)?|bug|patch(ed)?|resolv(ed|es)?)\b/i, "fixed"],
  [/^(security|cve)\b/i, "security"],
];
const CONVENTIONAL = { feat: "added", fix: "fixed", perf: "changed", refactor: "changed", docs: "changed", chore: "changed", security: "security" };

/** Split markdown into releases: a heading with a version or date, then its bullets. */
export function parseChangelog(md) {
  const releases = [];
  let cur = null;
  let section = null;
  for (const raw of String(md).split(/\r?\n/)) {
    const h = raw.match(/^#{2,3}\s+(.*)$/);
    if (h) {
      const text = h[1].replace(/[\[\]]/g, "").trim();
      const version = text.match(/\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\b/);
      const date = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      const kindWord = Object.keys({ added: 1, removed: 1, changed: 1, fixed: 1, security: 1, deprecated: 1 }).find((k) => text.toLowerCase().startsWith(k));
      if (version || date) {
        cur = { heading: text, version: version ? version[1] : null, date: date ? date[1] : null, entries: [] };
        releases.push(cur);
        section = null;
      } else if (kindWord) section = kindWord === "deprecated" ? "removed" : kindWord;
      else cur = null; // a heading that is neither a release nor a section (for example "Unreleased") ends the release
      continue;
    }
    const b = raw.match(/^\s*[-*+]\s+(.*\S)\s*$/);
    if (b && cur) {
      const entry = classifyEntry(b[1], section);
      if (entry) cur.entries.push(entry);
    }
  }
  return releases;
}

export function classifyEntry(line, section = null) {
  let text = line.replace(/\s*\(#\d+\)\s*$/, "").replace(/\*\*/g, "").replace(/`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
  let kind = section;
  const conv = text.match(/^(\w+)(?:\([^)]*\))?!?:\s*(.*)$/);
  if (conv && CONVENTIONAL[conv[1].toLowerCase()]) {
    kind = CONVENTIONAL[conv[1].toLowerCase()];
    text = conv[2];
  } else {
    for (const [re, k] of KINDS) if (re.test(text)) { kind = kind || k; break; }
  }
  if (!kind || !text) return null;
  const subject = text.replace(/^(add(ed|s)?|new|introduc(ed|es)?|launch(ed)?|support(ed|s)?|remov(ed|es)?|drop(ped|s)?|deprecat(ed|es)?|chang(ed|es)?|updat(ed|es)?|improv(ed|es)?)\s*:?\s*/i, "").split(/\s+[-–]\s+|:\s|\.\s|;\s/)[0].replace(/[.]+$/, "").trim();
  return { kind, text: text.replace(/[.]+$/, ""), subject: subject || text };
}

const when = (r) => (r.version ? `version ${r.version}` : r.heading) + (r.date ? ` (${r.date})` : "");

/** One FAQ entry per qualifying bullet. The answer repeats the changelog line and says when. */
export function buildFaq(releases, { brand, includeFixes = false, max = 8 }) {
  const out = [];
  for (const r of releases) {
    for (const e of r.entries) {
      if ((e.kind === "fixed" || e.kind === "security") && !includeFixes) continue;
      const when_ = when(r);
      let q, a;
      if (e.kind === "added") {
        q = `Does ${brand} support ${e.subject}?`;
        a = `Yes. ${brand} added this in ${when_}: ${e.text}.`;
      } else if (e.kind === "removed") {
        q = `What happened to ${e.subject} in ${brand}?`;
        a = `In ${when_}: ${e.text}.`;
      } else if (e.kind === "changed") {
        q = `What changed about ${e.subject} in ${brand}?`;
        a = `In ${when_}: ${e.text}.`;
      } else {
        q = `Has ${brand} fixed ${e.subject}?`;
        a = `Yes, in ${when_}: ${e.text}.`;
      }
      out.push({ question: q, answer: a, kind: e.kind, release: when_ });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** JSON-LD safe to place in a script tag: "<" is escaped so the text cannot close the tag. */
export function faqJsonLd(faq) {
  const doc = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
  };
  return JSON.stringify(doc, null, 2).replace(/</g, "\\u003c");
}

export function llmsLine({ brand, url, latest }) {
  if (!url) return null;
  const note = latest ? `what changed in ${brand}, latest ${when(latest)}` : `what changed in ${brand}`;
  return `- [${brand} changelog](${url}): ${note}`;
}

/** Three questions to track in an AI visibility check, from the newest additions. Buyer wording, not branded for two of three. */
export function trackQuestions(releases, { brand, category }) {
  const added = releases.flatMap((r) => r.entries.filter((e) => e.kind === "added").map((e) => e.subject));
  const subjects = [...new Set(added)];
  const cat = category || "tools";
  const out = [];
  if (subjects[0]) out.push(`Which ${cat} support ${subjects[0]}?`);
  if (subjects[1] || subjects[0]) out.push(`What is the best ${cat} with ${subjects[1] || subjects[0]}?`);
  if (subjects[0]) out.push(`Does ${brand} support ${subjects[0]}?`);
  return out.slice(0, 3);
}

export function renderMarkdown({ faq, jsonLd, llms, track, notes }) {
  const L = ["# FAQ from release notes", "", "## FAQ entries", ""];
  if (!faq.length) L.push("No added, removed or changed entries found. Check the changelog headings (a version or a date) and bullets.", "");
  for (const f of faq) L.push(`**${f.question}**`, "", f.answer, "");
  L.push("## FAQPage JSON-LD", "", "Put the same text on the page where visitors can read it. Structured data that does not match the visible text can be ignored.", "", "```json", jsonLd, "```", "", "## llms.txt line", "", llms ? `\`\`\`text\n${llms}\n\`\`\`` : "Pass --url with the public changelog URL to get this line.", "", "## Three questions to track", "");
  if (track.length) track.forEach((t, i) => L.push(`${i + 1}. ${t}`));
  else L.push("No added features found to base a question on.");
  L.push("", "## Check before publishing", "", ...notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}

export function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const file = argv[0];
  const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  if (!file || file === "--help" || !flag("--brand")) {
    io.stderr.write('Usage: node faq.mjs CHANGELOG.md --brand "Name" [--category "..."] [--url https://...] [--latest 3] [--max 8] [--include-fixes] [--json]\n');
    return file === "--help" ? 0 : 1;
  }
  try {
    const releases = parseChangelog(fs.readFileSync(file, "utf8")).slice(0, Number(flag("--latest") || 3));
    if (!releases.length) throw new Error("No releases found. Each release needs a heading with a version (1.2.0) or a date (2026-12-01).");
    const brand = flag("--brand");
    const faq = buildFaq(releases, { brand, includeFixes: argv.includes("--include-fixes"), max: Number(flag("--max") || 8) });
    const result = {
      faq,
      jsonLd: faqJsonLd(faq),
      llms: llmsLine({ brand, url: flag("--url"), latest: releases[0] }),
      track: trackQuestions(releases, { brand, category: flag("--category") }),
      notes: [
        "Every answer repeats a line from the changelog. Read each one against the live product and edit it. A wrong answer here is worse than none.",
        "Add the date. Features change; stale answers are how engines end up quoting old facts.",
        "The FAQ text on the page and in the JSON-LD must match.",
        "Nothing is published by this script.",
      ],
    };
    io.stdout.write(argv.includes("--json") ? JSON.stringify(result, null, 2) + "\n" : renderMarkdown(result));
    return 0;
  } catch (err) {
    io.stderr.write(`${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("faq.mjs")) {
  process.exitCode = main(process.argv.slice(2));
}
