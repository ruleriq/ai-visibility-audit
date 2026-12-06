import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  auditJsVisibility,
  decodeEntities,
  isBlockedIp,
  main,
  parseArgs,
  renderMarkdown,
} from "../check.mjs";

test("flags an empty SPA hydration shell as hidden", () => {
  const html = `<!doctype html><html><head><title>Acme</title></head><body><div id="__next"></div><script src="/app.js"></script></body></html>`;
  const result = auditJsVisibility(html);
  assert.equal(result.status, "hidden");
  assert.equal(result.hydrationShell, true);
  assert.ok(result.findings.some((finding) => finding.id === "spa-shell" && finding.severity === "high"));
});

test("flags prices that exist only in hydration script JSON", () => {
  const html = `<!doctype html><html><body>
    <main><h1>Pricing</h1><p>Choose your monthly or annual billing plan below.</p><div id="pricing-mount"></div></main>
    <script id="__NEXT_DATA__" type="application/json">{"plans":[{"name":"Starter","price":"$39/mo"},{"name":"Growth","price":"$129/mo"}]}</script>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.equal(result.status, "hidden");
  assert.deepEqual(result.visiblePrices, []);
  assert.deepEqual(result.scriptOnlyPrices, ["$39/mo", "$129/mo"]);
  assert.equal(result.billingToggleRisk, true);
  assert.ok(result.findings.some((finding) => finding.id === "script-only-prices"));
  assert.ok(result.findings.some((finding) => finding.id === "billing-toggle-risk"));
});

test("does not falsely flag JSON-LD Offer prices as script-only JavaScript", () => {
  const html = `<!doctype html><html><head>
    <script type="application/ld+json">{"@type":"Offer","price":"$99/mo"}</script>
  </head><body>
    <main><h1>Pricing</h1><p>Growth is $39/mo and Pro is $99/mo. Simple transparent plans for teams.</p></main>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.equal(result.status, "ok");
  assert.deepEqual(result.visiblePrices, ["$39/mo", "$99/mo"]);
  assert.deepEqual(result.scriptOnlyPrices, []);
  assert.equal(result.findings.length, 0);
});

test("flags billing toggle risk when both cycles appear with only one visible price", () => {
  const html = `<!doctype html><html><body>
    <main><h1>Pricing</h1><button>Monthly</button><button>Annual</button><p>Pro plan starts at $99/mo.</p></main>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.equal(result.status, "at_risk");
  assert.equal(result.billingToggleRisk, true);
  assert.ok(result.findings.some((finding) => finding.id === "billing-toggle-risk"));
});

test("passes clean SSR pricing HTML with both billing cycles visible", () => {
  const html = `<!doctype html><html><body>
    <main><h1>Pricing</h1><p>Monthly or annual plans: Growth $39/mo ($390/yr), Pro $99/mo ($990/yr), Agency $199/mo.</p></main>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.equal(result.status, "ok");
  assert.equal(result.hydrationShell, false);
  assert.equal(result.billingToggleRisk, false);
  assert.ok(result.visiblePrices.length >= 4);
  assert.equal(result.findings.length, 0);
});

test("ignores Next.js RSC module ids and bare JavaScript identifiers", () => {
  const html = `<!doctype html><html><body>
    <main><h1>Pricing</h1><p>Growth is $39/mo for teams.</p></main>
    <script>const $7 = 1; const $1 = 2; const mods = ["$11", "$12", "$13"];</script>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.deepEqual(result.visiblePrices, ["$39/mo"]);
  assert.deepEqual(result.scriptOnlyPrices, []);
  assert.equal(result.status, "ok");
});

test("keeps a bare script price when it sits in a price context", () => {
  const html = `<!doctype html><html><body>
    <main><h1>Pricing</h1><p>Choose monthly or annual billing.</p></main>
    <script type="application/json">{"price":"$39","annual":"$390","tier":"Pro"}</script>
  </body></html>`;
  const result = auditJsVisibility(html, { isPricingPage: true });
  assert.deepEqual(result.scriptOnlyPrices, ["$39", "$390"]);
  assert.equal(result.status, "hidden");
});

test("decodes the entities a pricing page actually contains", () => {
  assert.equal(decodeEntities("Plans &amp; pricing from &pound;9"), "Plans & pricing from £9");
  assert.equal(decodeEntities("&#36;39 &#x20AC;9"), "$39 €9");
});

test("blocks loopback, private, link-local, metadata, reserved and mapped addresses", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "2001:db8::1",
  ]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"]) {
    assert.equal(isBlockedIp(ip), false, ip);
  }
});

test("rejects an incomplete CLI and unknown options", () => {
  assert.throws(() => parseArgs(["--wat"]), /Unknown option/);
  assert.throws(() => parseArgs(["--url"]), /needs a value/);
  assert.throws(() => parseArgs(["--fail-on", "ok"]), /at_risk or hidden/);
});

test("main reads a local file, prints JSON, and can fail on hidden pricing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruleriq-js-pricing-"));
  try {
    const file = path.join(dir, "pricing.html");
    fs.writeFileSync(
      file,
      `<!doctype html><html><body><main><h1>Pricing</h1><p>Monthly or annual.</p></main><script type="application/json">{"price":"$129/mo"}</script></body></html>`,
    );
    let out = "";
    const code = await main(["--file", file, "--json", "--fail-on", "hidden"], {
      stdout: { write: (chunk) => (out += chunk) },
      stderr: { write: () => {} },
    });
    assert.equal(code, 1);
    const parsed = JSON.parse(out);
    assert.equal(parsed.status, "hidden");
    assert.deepEqual(parsed.scriptOnlyPrices, ["$129/mo"]);

    const markdown = renderMarkdown(parsed, file);
    assert.match(markdown, /## JS pricing check/);
    assert.doesNotMatch(markdown, /—/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
