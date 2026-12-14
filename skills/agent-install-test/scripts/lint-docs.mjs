#!/usr/bin/env node
// Static checks on setup docs, for the "can an agent install this from the docs alone?" test.
// Zero dependencies, Node 20.6+, no network, no AI model.
//
//   node lint-docs.mjs ./docs/quickstart.md [more files or folders] [--json]
//
// Save a live page first if you need to (curl -sL https://example.com/docs/start -o start.html), so the check
// sees the raw server HTML an AI crawler gets. Findings are hints for the agent test, not a verdict.

import fs from "node:fs";
import path from "node:path";

const EXT = new Set([".md", ".mdx", ".txt", ".html", ".htm"]);

const SCREENSHOT_PHRASES = /\b(as shown (below|above|in the (image|screenshot|video))|see (the )?(screenshot|image|video|gif)|watch (the|this) video|in the screenshot|screenshot below)\b/i;
const OLD_RUNTIME = /\b(node(?:\.js)?\s*v?(?:[0-9]|1[0-8])(?:\.|\b)|python\s*2(?:\.|\b)|php\s*5(?:\.|\b)|ruby\s*2\.[0-6])/i;
const VERIFY = /\b(you should see|expected output|verify|to confirm|check that|should print|should return|it works if|success(ful)?ly)\b/i;
const PREREQ = /\b(prerequisites?|requirements?|before you begin|you(?:'ll| will) need|requires?)\b/i;
const KEY_USE = /\b(api[ _-]?key|access token|secret key|client secret|bearer token)\b/i;
const KEY_WHERE = /\b(get (your|an?) (api )?key|create (an?|your) (api )?key|dashboard|settings\s*(>|→|->)|generate (an?|your) (api )?(key|token))\b/i;

export function listFiles(target, out = []) {
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target).sort()) {
      if (name.startsWith(".") || name === "node_modules") continue;
      listFiles(path.join(target, name), out);
    }
  } else if (EXT.has(path.extname(target).toLowerCase())) out.push(target);
  return out;
}

const visibleText = (html) =>
  html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Check one document. Returns findings: { severity, line, rule, message }. */
export function checkDoc(name, source) {
  const findings = [];
  const add = (severity, line, rule, message) => findings.push({ file: name, severity, line, rule, message });
  const isHtml = /\.html?$/i.test(name) || /^\s*<!doctype html|<html[\s>]/i.test(source);
  const lines = source.split(/\r?\n/);

  if (isHtml) {
    const text = visibleText(source);
    if (text.length < 300 && /<script/i.test(source)) {
      add("high", 1, "js-only", `Only ${text.length} characters of text before JavaScript runs. An agent that does not run scripts sees an empty page.`);
    }
    const imgs = [...source.matchAll(/<img\b[^>]*>/gi)];
    imgs.filter((m) => !/\balt=["'][^"']+["']/i.test(m[0])).forEach(() => add("low", 1, "image-no-alt", "An image has no alt text."));
  }

  let fenceOpen = false;
  let steps = 0;
  let imageOnlySteps = 0;
  let codeBlocks = 0;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (/^\s*```/.test(line)) {
      if (!fenceOpen) {
        codeBlocks += 1;
        if (/^\s*```\s*$/.test(line)) add("low", n, "code-no-language", "Code block with no language tag. Say which shell or language it is.");
      }
      fenceOpen = !fenceOpen;
      return;
    }
    if (fenceOpen) {
      if (/\bcurl\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/.test(line)) add("medium", n, "pipe-to-shell", "Install script piped into a shell. Agents often refuse this. Offer a download-then-inspect option.");
      if (/<your[-_ ]?[a-z-]*>|YOUR_[A-Z_]+|xxxx+/i.test(line) && !/(api|key|token|secret|id|url)/i.test(line)) add("low", n, "placeholder", "Placeholder that does not say what to put there.");
      return;
    }
    if (/^\s*(\d+[.)]|[-*])\s+/.test(line) && /^\s*\d+[.)]/.test(line)) {
      steps += 1;
      const body = line.replace(/^\s*\d+[.)]\s+/, "").trim();
      if (/^(!\[[^\]]*\]\([^)]+\)|<img\b[^>]*>)$/.test(body)) {
        imageOnlySteps += 1;
        add("high", n, "image-only-step", "A numbered step that is only an image. Write the step as text.");
      }
    }
    if (SCREENSHOT_PHRASES.test(line)) add("medium", n, "points-at-image", "Points at an image or video for something the text should say.");
    if (OLD_RUNTIME.test(line)) add("medium", n, "old-runtime", "Mentions an old runtime version. Check it is still supported.");
    if (/@latest\b|:latest\b/.test(line)) add("low", n, "unpinned-version", "Uses a latest tag. Say which version this was tested with.");
    if (/!\[\s*\]\(/.test(line)) add("low", n, "image-no-alt", "An image has no alt text.");
  });

  if (fenceOpen) add("medium", lines.length, "unclosed-fence", "A code block is never closed.");
  const flat = source;
  if (steps >= 2 && !VERIFY.test(flat)) add("medium", 1, "no-verify-step", "Numbered steps but nothing says how to confirm it worked (expected output, a command to run, what you should see).");
  if (steps + codeBlocks > 0 && !PREREQ.test(flat)) add("low", 1, "no-prereqs", "No prerequisites or requirements stated (runtime, version, account).");
  if (KEY_USE.test(flat) && !KEY_WHERE.test(flat)) add("medium", 1, "key-source-missing", "Mentions an API key or token but not where to get one.");
  if (steps > 0 && imageOnlySteps / steps > 0.3) add("high", 1, "mostly-screenshots", "Over 30% of the steps are images only.");
  return findings;
}

export function summarize(findings, fileCount) {
  const count = (s) => findings.filter((f) => f.severity === s).length;
  return { files: fileCount, high: count("high"), medium: count("medium"), low: count("low"), findings };
}

export function render(summary) {
  const lines = [`# Setup docs check: ${summary.files} file(s), ${summary.high} high, ${summary.medium} medium, ${summary.low} low`, ""];
  if (!summary.findings.length) lines.push("No static problems found. That does not mean an agent can install it. Run the agent test.");
  for (const f of summary.findings) lines.push(`- [${f.severity}] ${f.file}:${f.line} ${f.rule}: ${f.message}`);
  lines.push("", "These are static hints. The real test is whether an agent with only these docs gets to a working install.");
  return lines.join("\n");
}

export function main(argv = process.argv.slice(2)) {
  const json = argv.includes("--json");
  const paths = argv.filter((a) => a !== "--json");
  if (paths.some((p) => p.startsWith("--"))) throw new Error(`Unknown option ${paths.find((p) => p.startsWith("--"))}.`);
  if (!paths.length) throw new Error("Give at least one docs file or folder.");
  const files = paths.flatMap((p) => listFiles(p));
  if (!files.length) throw new Error("No .md .mdx .txt or .html files found.");
  const findings = files.flatMap((f) => checkDoc(f, fs.readFileSync(f, "utf8")));
  const summary = summarize(findings, files.length);
  return json ? JSON.stringify(summary, null, 2) : render(summary);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(main());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
