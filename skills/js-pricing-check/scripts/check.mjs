#!/usr/bin/env node
// Raw-HTML vs. JS-hidden pricing check. Zero dependencies, Node 20.6+.
//
//   node check.mjs --url https://example.com/pricing [--json] [--pricing-page] [--fail-on hidden]
//   node check.mjs --file ./pricing.html [--json] [--pricing-page] [--fail-on at_risk]
//
// Fetches the server's raw HTML without running JavaScript, or reads a saved file, then reports whether
// plan prices and billing-toggle prices are visible to a crawler that does not execute client scripts.
// It never runs a browser and never calls an AI model.
//
// --url is SSRF-safe: http/https only, private/loopback/link-local/metadata/reserved IPs refused, and the
// resolved address is pinned for the request. Redirects are re-checked the same way.

import dns from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

export const MAX_BYTES = 2_000_000;
export const TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;
export const USER_AGENT = "RulerIQ-JsPricingCheck/1.0 (+https://ruleriq.com/open-source)";

const PRICE_RE = /(?:[$€£])\s?\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*\/\s*(?:mo|month|yr|year|user|seat))?/gi;
// Next.js RSC data contains module references like "$7" and "$11", and JavaScript allows $7 as an
// identifier. A bare script token only counts when the text before it is an explicit price key.
const PRICE_KEY_BEFORE_RE =
  /(?:price|amount|cost|monthly|annual|annually|yearly|billing|usd|eur|gbp)["']?\s*[:=]\s*["']?$/i;
const SPA_SHELL_RE =
  /<div[^>]+id\s*=\s*["'](?:root|app|__next|__nuxt|___gatsby|svelte)["'][^>]*>\s*<\/div>/i;
const PRICING_HINT_RE = /\b(pricing|plans?|billing|subscription|per month|\/mo|\/month|annually|monthly)\b/i;
const TOGGLE_HINT_RE = /\b(monthly|annual|annually|yearly)\b/gi;
const SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  pound: "£",
  euro: "€",
  cent: "¢",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

export function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const number =
        entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Visible raw text: scripts, styles, noscript, templates, SVG and comments removed, tags stripped. */
export function visibleText(html) {
  return decodeEntities(
    String(html)
      .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePrice(raw) {
  return raw.replace(/\s+/g, "").toLowerCase();
}

export function extractPrices(text) {
  const seen = new Map();
  for (const match of String(text).matchAll(PRICE_RE)) {
    const clean = match[0].replace(/\s+/g, "");
    const key = normalizePrice(clean);
    if (!seen.has(key)) seen.set(key, clean);
  }
  return [...seen.values()];
}

function looksLikePrice(raw, index, source) {
  const compact = raw.replace(/\s+/g, "");
  if (/\/\s*(?:mo|month|yr|year|user|seat)/i.test(raw)) return true;
  if (/\.\d{1,2}$/.test(compact) || /,\d{3}/.test(compact)) return true;

  // Bare tokens with no suffix, decimal or thousands separator only count when the text immediately
  // before them is an explicit price key (`"price":"$39"`, `annual = "$390"`). This keeps Next.js
  // module ids ($7, $11) and JavaScript identifiers out of the report.
  const before = source.slice(Math.max(0, index - 40), index);
  return PRICE_KEY_BEFORE_RE.test(before);
}

/** Text inside <script> blocks, excluding application/ld+json, which crawlers can read. */
export function scriptText(html) {
  const parts = [];
  for (const match of String(html).matchAll(SCRIPT_BLOCK_RE)) {
    const attrs = match[1] ?? "";
    if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
    const body = match[2] ?? "";
    if (body.trim()) parts.push(body);
  }
  return parts.join("\n");
}

/**
 * Inspect raw server HTML for pricing that a JavaScript-skipping crawler cannot see.
 * Pure and deterministic: no network, no browser, no model.
 */
export function auditJsVisibility(html, { isPricingPage = false } = {}) {
  const text = visibleText(html);
  const rawWordCount = text.split(" ").filter(Boolean).length;
  const visiblePrices = extractPrices(text);
  const visibleKeys = new Set(visiblePrices.map(normalizePrice));

  const scripts = scriptText(html);
  const scriptOnlyPrices = [];
  const seenScript = new Set();
  for (const match of scripts.matchAll(PRICE_RE)) {
    const raw = match[0];
    const key = normalizePrice(raw);
    if (visibleKeys.has(key) || seenScript.has(key)) continue;
    if (!looksLikePrice(raw, match.index ?? 0, scripts)) continue;
    seenScript.add(key);
    scriptOnlyPrices.push(raw.replace(/\s+/g, ""));
  }

  const hydrationShell = SPA_SHELL_RE.test(html) && rawWordCount < 80;
  const looksLikePricing = isPricingPage === true || PRICING_HINT_RE.test(text);
  const toggleTerms = new Set([...(text.match(TOGGLE_HINT_RE) ?? [])].map((term) => term.toLowerCase()));
  const hasBothCycles =
    toggleTerms.has("monthly") &&
    (toggleTerms.has("annual") || toggleTerms.has("annually") || toggleTerms.has("yearly"));
  const billingToggleRisk =
    looksLikePricing && hasBothCycles && (scriptOnlyPrices.length > 0 || visiblePrices.length <= 1);

  const findings = [];
  if (hydrationShell) {
    findings.push({
      id: "spa-shell",
      severity: "high",
      detail: `Raw HTML contains an empty app mount and only ${rawWordCount} visible words.`,
      fix: "Server-render or statically pre-render this page so product facts, pricing and FAQs appear in the initial HTML.",
    });
  }
  if (scriptOnlyPrices.length > 0) {
    findings.push({
      id: "script-only-prices",
      severity: "high",
      detail: `Found ${scriptOnlyPrices.length} price value(s) only inside <script> or hydration data (${scriptOnlyPrices
        .slice(0, 5)
        .join(", ")}), not in visible raw HTML.`,
      fix: "Render every plan price directly in the server HTML, not only in client state or hydration JSON, so crawlers that skip JavaScript can read them.",
    });
  } else if (looksLikePricing && visiblePrices.length === 0) {
    findings.push({
      id: "pricing-no-visible-prices",
      severity: "medium",
      detail: "The page references pricing or plans, but no currency price tokens were found in the visible raw HTML.",
      fix: "Verify with JavaScript disabled that every plan price is in the server HTML, and add a plain-text pricing table or Offer JSON-LD.",
    });
  }
  if (billingToggleRisk) {
    findings.push({
      id: "billing-toggle-risk",
      severity: "medium",
      detail: "The page names monthly and annual billing while alternate price values appear missing from the raw HTML.",
      fix: "Include both monthly and annual rates in the initial HTML, not only in client JavaScript state.",
    });
  }

  const hasHigh = findings.some((finding) => finding.severity === "high");
  const hasMedium = findings.some((finding) => finding.severity === "medium");
  const status = hasHigh ? "hidden" : hasMedium ? "at_risk" : "ok";

  const sentence =
    status === "hidden"
      ? hydrationShell
        ? `The server sent a client-rendered shell with only ${rawWordCount} visible words; crawlers that skip JavaScript will miss the page content.`
        : `Found ${scriptOnlyPrices.length} price value(s) in client scripts (${scriptOnlyPrices
            .slice(0, 3)
            .join(", ")}) that are missing from the visible server HTML.`
      : status === "at_risk"
        ? "Pricing or billing-toggle details look partly dependent on client JavaScript; check the page with JavaScript off."
        : visiblePrices.length > 0
          ? `Found ${visiblePrices.length} visible price value(s) in the raw server HTML with no script-only pricing gaps detected.`
          : `Raw server HTML contains ${rawWordCount} visible words with no client-only hydration shell detected.`;

  return {
    status,
    rawWordCount,
    visiblePrices,
    scriptOnlyPrices,
    hydrationShell,
    billingToggleRisk,
    findings,
    sentence,
  };
}

// --- SSRF guard ---------------------------------------------------------------------------------

function blockedIpv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** True for any address that must never be fetched from a user-supplied URL. */
export function isBlockedIp(ip) {
  const value = String(ip).trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIPv4(value)) return blockedIpv4(value);
  if (!net.isIPv6(value)) return true;

  if (value === "::" || value === "::1") return true;

  const mapped = value.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return blockedIpv4(mapped[1]);

  const hexMapped = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const high = parseInt(hexMapped[1], 16);
    const low = parseInt(hexMapped[2], 16);
    return blockedIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }

  const first = parseInt(value.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link local
    (first & 0xff00) === 0xff00 || // multicast
    value.startsWith("2001:db8") || // documentation
    value.startsWith("2002:") || // 6to4
    value.startsWith("64:ff9b:") || // NAT64
    value.startsWith("2001:0:") // Teredo
  );
}

async function resolvePublic(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) throw new Error("Refusing to fetch localhost.");
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new Error(`Refusing to fetch private or reserved address ${host}.`);
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  let timer;
  let results;
  try {
    results = await Promise.race([
      dns.lookup(host, { all: true, verbatim: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS lookup timed out.")), 5_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(results) || results.length === 0) throw new Error(`Could not resolve ${host}.`);
  for (const result of results) {
    if (isBlockedIp(result.address)) throw new Error(`Refusing to fetch ${host}: it resolves to a private or reserved address.`);
  }
  return results[0];
}

function readStream(stream, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    stream.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        stream.destroy(new Error(`Response is larger than ${maxBytes} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

function decompress(response) {
  const encoding = String(response.headers["content-encoding"] ?? "").toLowerCase();
  if (encoding.includes("br")) return response.pipe(zlib.createBrotliDecompress());
  if (encoding.includes("gzip")) return response.pipe(zlib.createGunzip());
  if (encoding.includes("deflate")) return response.pipe(zlib.createInflate());
  return response;
}

async function requestOnce(url) {
  const target = await resolvePublic(url.hostname);
  const secure = url.protocol === "https:";
  const transport = secure ? https : http;
  const options = {
    hostname: target.address,
    family: target.family,
    port: url.port || (secure ? 443 : 80),
    path: `${url.pathname || "/"}${url.search}`,
    method: "GET",
    agent: false,
    timeout: TIMEOUT_MS,
    headers: {
      Host: url.host,
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      "Accept-Encoding": "gzip, deflate, br",
      "Accept-Language": "en-US,en;q=0.8",
      Connection: "close",
    },
    ...(secure ? { servername: url.hostname.replace(/^\[|\]$/g, ""), rejectUnauthorized: true } : {}),
  };

  return new Promise((resolve, reject) => {
    const request = transport.request(options, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        response.resume();
        resolve({ status, headers: response.headers, body: Buffer.alloc(0) });
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`HTTP ${status} from ${url.host}.`));
        return;
      }
      readStream(decompress(response), MAX_BYTES).then(
        (body) => resolve({ status, headers: response.headers, body }),
        reject,
      );
    });
    request.on("timeout", () => request.destroy(new Error("Request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

function decodeBody(body, contentType) {
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(String(contentType))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(body);
  }
}

/** Fetch raw HTML with redirects, re-validating and re-pinning every hop. */
export async function fetchRawHtml(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Enter a full http:// or https:// URL.");
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only http:// and https:// URLs are allowed.");
  if (url.username || url.password) throw new Error("URLs with credentials are not allowed.");

  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const { status, headers, body } = await requestOnce(url);
    if (status >= 300 && status < 400) {
      const location = headers.location;
      if (!location) throw new Error(`HTTP ${status} redirect with no Location header.`);
      url = new URL(String(location), url);
      if (!/^https?:$/.test(url.protocol)) throw new Error("Redirected to a non-http(s) URL.");
      if (url.username || url.password) throw new Error("Redirected to a URL with credentials.");
      continue;
    }
    return { html: decodeBody(body, headers["content-type"]), status, finalUrl: url.toString() };
  }
  throw new Error(`More than ${MAX_REDIRECTS} redirects.`);
}

// --- CLI ----------------------------------------------------------------------------------------

function isPricingSource(source) {
  try {
    return /pricing|plans?|billing|price/i.test(new URL(source).pathname);
  } catch {
    return /pricing|plans?|billing|price/i.test(source);
  }
}

export function parseArgs(argv) {
  const args = { json: false, pricingPage: false, failOn: null, url: null, file: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--pricing-page") args.pricingPage = true;
    else if (arg === "--url" || arg === "--file" || arg === "--fail-on") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value.`);
      i += 1;
      if (arg === "--url") args.url = value;
      else if (arg === "--file") args.file = value;
      else args.failOn = value;
    } else if (arg.startsWith("--url=")) args.url = arg.slice(6);
    else if (arg.startsWith("--file=")) args.file = arg.slice(7);
    else if (arg.startsWith("--fail-on=")) args.failOn = arg.slice(10);
    else throw new Error(`Unknown option ${arg}.`);
  }
  if (args.failOn && !["at_risk", "hidden"].includes(args.failOn)) {
    throw new Error("--fail-on must be at_risk or hidden.");
  }
  return args;
}

export function renderMarkdown(result, source) {
  const list = (items) => (items.length ? items.join(", ") : "none");
  const findings = result.findings.length
    ? result.findings
        .map((finding) => `- **${finding.severity === "high" ? "High" : "Medium"}: ${finding.id}.** ${finding.detail} Fix: ${finding.fix}`)
        .join("\n")
    : "- No issues found in the raw HTML.";

  return [
    `## JS pricing check: ${source}`,
    "",
    `**Status: ${result.status}.** ${result.sentence}`,
    "",
    "| Raw HTML | Result |",
    "|---|---|",
    `| Visible words | ${result.rawWordCount} |`,
    `| Visible prices | ${list(result.visiblePrices)} |`,
    `| Script-only prices | ${list(result.scriptOnlyPrices)} |`,
    `| Hydration shell | ${result.hydrationShell ? "yes" : "no"} |`,
    `| Billing toggle risk | ${result.billingToggleRisk ? "yes" : "no"} |`,
    "",
    "### Findings",
    "",
    findings,
    "",
    "### What this means",
    "",
    "- This reads raw server HTML only. It does not run JavaScript or prove what a browser shows.",
    "- It finds currency tokens (`$`, `€`, `£`). Prices written as words or baked into images are not detected.",
    "- `application/ld+json` is excluded from the script-only test because crawlers can read structured data.",
    "- It does not prove a specific crawler failed to index the page. It shows what that crawler receives.",
    "",
    "For recurring checks across ChatGPT, Perplexity, Gemini and Claude, see https://ruleriq.com/mcp.",
    "",
  ].join("\n");
}

function usage() {
  return [
    "Usage: node check.mjs --url https://example.com/pricing [--json] [--pricing-page] [--fail-on hidden]",
    "       node check.mjs --file ./pricing.html [--json] [--pricing-page] [--fail-on at_risk]",
    "",
    "Reads raw server HTML without running JavaScript and reports whether plan prices and billing",
    "toggle prices are visible to crawlers that skip client scripts. No browser, no AI model.",
  ].join("\n");
}

export async function main(
  argv,
  { stdout = process.stdout, stderr = process.stderr, fetchHtml = fetchRawHtml } = {},
) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  if (args.help) {
    stdout.write(`${usage()}\n`);
    return 0;
  }
  if (!args.url && !args.file) {
    stderr.write(`${usage()}\n`);
    return 1;
  }
  if (args.url && args.file) {
    stderr.write("Use --url or --file, not both.\n");
    return 1;
  }

  let html;
  let source;
  try {
    if (args.file) {
      source = args.file;
      const stat = fs.statSync(args.file);
      if (stat.size > MAX_BYTES) throw new Error(`File is larger than ${MAX_BYTES} bytes.`);
      html = fs.readFileSync(args.file, "utf8");
    } else {
      const fetched = await fetchHtml(args.url);
      html = fetched.html;
      source = fetched.finalUrl;
    }
  } catch (error) {
    stderr.write(`Could not read the page: ${error.message}\n`);
    return 1;
  }

  const result = auditJsVisibility(html, {
    isPricingPage: args.pricingPage || isPricingSource(source),
  });
  const payload = { source, ...result };

  if (args.json) stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  else stdout.write(renderMarkdown(result, source));

  if (args.failOn === "hidden" && result.status === "hidden") return 1;
  if (args.failOn === "at_risk" && result.status !== "ok") return 1;
  return 0;
}

if (process.argv[1]?.endsWith("check.mjs")) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
