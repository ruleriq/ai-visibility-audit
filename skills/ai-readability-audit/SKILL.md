---
name: ai-readability-audit
description: Audit whether AI search crawlers and agents can read a live site or a local repo, then generate paste-ready fixes. Checks search-bot vs training-bot robots.txt (OAI-SearchBot, Claude-SearchBot, PerplexityBot vs GPTBot, ClaudeBot, Google-Extended), server-rendered pricing/comparison HTML, Accept text/markdown, Organization/SoftwareApplication/FAQPage JSON-LD, and llms.txt. Use when asked "can ChatGPT/Perplexity/Gemini/Claude read my site", why an AI quotes the wrong price, or to fix AI crawler, SSR, schema or llms.txt problems. Free, zero-spend, no API keys.
license: MIT
---

# AI readability audit

This skill checks the **input** side of AI visibility: whether the crawlers and retrieval systems can
read the pages that answer buyer questions. It is not a recommendation tracker. Readability is the
technical **10%** of the RulerIQ Score; the other 90% is what the four engines actually say.

**Rules**

- **$0 and no AI calls.** Use public fetches and the local CLI. Never ask for provider keys.
- **Never invent facts.** Plan names, prices, features and citations must come from the user's site or
  the user. If a value is unknown, write `[unknown]` and ask.
- **Do not deploy.** Open a branch and a PR for the user; never merge or publish without approval.
- **`/llms.txt` is not a silver bullet.** It is about 1% of the RulerIQ Score. Say so.
- **A bot user-agent 200 is not proof.** A WAF/CDN can still block the real crawler IP. Prefer server or
  Cloudflare logs when the user has them.

## Step 0: pick the target

- **Live URL:** `https://example.com` (or a domain; the CLI accepts both).
- **Local repo:** find the source of `robots.txt`, the pricing page, the root layout/JSON-LD, and
  `llms.txt`. Common paths: `public/robots.txt`, `app/robots.ts`, `src/app/robots.ts`,
  `public/llms.txt`, `app/llms.txt/route.ts`, `app/pricing/page.tsx`, `src/pages/pricing.tsx`.
- If the user only gives a repo and no live URL, inspect the repo and say that crawler behavior is
  unverified until it is deployed.

## Step 1: run the free CLI

Node 22+:

```bash
npx ruleriq-readability https://example.com --json
```

It returns `score` (0–100), `passed`, `checks`, `crawlers`, `signals` and `markdownSupported`.
The score weights are: crawlers **35**, server-rendered HTML **25**, JSON-LD **20** (entity 15 + FAQ
5), `/llms.txt` **10**, basics (title, meta description ≥50 chars, sitemap) **10**.

Useful fields:

| Field | Use |
|---|---|
| `crawlers[]` | `{token, engine, weight, allowed}` for `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot`, `Google-Extended`, `Bingbot`, `GPTBot`, `ClaudeBot` |
| `checks[]` | `crawlers`, `ssr`, `schema`, `llms`, `basics`; each has `passed`, `points`, `max`, `detail`, `fix` |
| `signals.wordCount` | visible text in the raw HTML (not after JavaScript) |
| `signals.jsonLdTypes` | JSON-LD `@type`s found in the raw HTML |
| `markdownSupported` | whether `Accept: text/markdown` returned markdown |

`--strict` exits 1 if a scored check fails; use it in CI if the user wants a gate. The CLI checks
`robots.txt` for `/` only. For `/pricing`, `/compare`, `/docs` and `/faq`, read the `robots.txt`
groups yourself with RFC 9309 longest-match (the agent can do this from the fetched text).

## Step 2: the five checks

### 1. `robots.txt`: search bots vs training bots

Search crawlers that matter for AI answers:

| Bot | What it feeds |
|---|---|
| `OAI-SearchBot` | ChatGPT search |
| `Claude-SearchBot` | Claude search |
| `PerplexityBot` | Perplexity |
| `Googlebot` | Google AI Overviews / AI Mode |
| `Bingbot` | Copilot / Bing |

Training crawlers are a separate choice: `GPTBot` (OpenAI training), `ClaudeBot` (Anthropic training),
and `Google-Extended` (Gemini training and grounding; the CLI labels it "Gemini grounding"). Blocking
training does **not** improve AI search answers, and blocking `Google-Extended` can affect Gemini
grounding. Do not block them blindly; explain the trade-off and let the user choose.

Check `/` **and** the paths with the facts: `/pricing`, `/compare`, `/docs`, `/faq`, and any page the
user wants cited. A blocked search crawler on `/pricing` is a P0 for price accuracy.

### 2. Server-rendered HTML (SSR)

Fetch the raw HTML without JavaScript:

```bash
curl -sS https://example.com/pricing -o /tmp/pricing.html
```

- If the pricing page is an empty app shell (`<div id="root"></div>`) or the prices are only in
  client scripts, crawlers that skip JavaScript cannot see them. That is the most common cause of
  "AI quotes the wrong price".
- Look for `<table>` comparison matrices and `<dl>` pricing specs in the raw HTML. They are what RAG
  chunkers extract cleanly.
- `signals.wordCount < 120` is a warning; `< 40` is effectively unreadable.
- The contract: every plan name, price and billing period a buyer needs is in the initial HTML.

### 3. `Accept: text/markdown`

```bash
curl -sSI -H 'Accept: text/markdown' https://example.com/pricing | grep -i '^content-type'
```

`text/markdown` or `text/plain` means an agent gets a clean mirror; `text/html` means HTML only. This
is informational in the CLI (not scored). A markdown mirror or a `Vary: Accept` response helps coding
agents and summarizers; it does not replace SSR HTML.

### 4. JSON-LD facts

Check the raw HTML for `Organization`, `SoftwareApplication`, `Product` and `FAQPage`. The goal is
disambiguation, not rich-result decoration:

- `Organization`: `name`, `url`, `sameAs` (real profiles only), `logo`.
- `SoftwareApplication`: `name`, `applicationCategory`, `operatingSystem`, `offers` with the real
  `price` and `priceCurrency`.
- `FAQPage`: the exact questions and answers a buyer asks, with the same facts as the visible page.
- Do **not** add `aggregateRating`, reviews, awards or prices you cannot verify. Fake proof violates
  the project's honesty rule and can be penalized.

### 5. `/llms.txt`

A valid file has an H1, a one-line summary, and markdown links to the pages that answer buyer
questions. It must be text, not HTML. It is about **1%** of the RulerIQ Score; present it as a small
convenience, never as the fix.

## Step 3: inspect a local repo

Run the CLI first if the site is live, then confirm the source:

```bash
rg -n "user-agent|disallow|allow" public/robots.txt app/robots.ts src/app/robots.ts 2>/dev/null
rg -n "llms" app src public 2>/dev/null
rg -n "FAQPage|SoftwareApplication|Organization|@type" app src 2>/dev/null | head -40
```

For the pricing page, open the source and check whether the prices are in the server-rendered JSX /
template, not only in a client component's state or a `useEffect`. If the page is client-rendered,
the fix is SSR/SSG (Next.js: a server component or `generateStaticParams`), not another meta tag.

## Step 4: generate paste-ready fixes

Fill every placeholder from the user's real site. Do not copy the examples' numbers.

### `robots.txt` diff

```txt
# Search crawlers: let them read the pages that answer buyer questions.
User-agent: OAI-SearchBot
Allow: /
User-agent: Claude-SearchBot
Allow: /
User-agent: PerplexityBot
Allow: /
User-agent: Googlebot
Allow: /

# Training crawlers: optional. Blocking these does not stop AI search answers.
# Google-Extended also controls Gemini grounding; leave it allowed if Gemini matters.
User-agent: GPTBot
Disallow: /
```

If the site has a WAF, add the crawler IP ranges from each operator's published list; do not rely on
the user-agent string.

### SSR pricing and comparison facts

```html
<dl>
  <div>
    <dt>Starter</dt>
    <dd><strong>$[price]/month</strong> — [what is included].</dd>
  </div>
  <div>
    <dt>Growth</dt>
    <dd><strong>$[price]/month</strong> — [what is included].</dd>
  </div>
</dl>

<table>
  <caption>[Brand] vs [competitor]</caption>
  <thead>
    <tr><th>Capability</th><th>[Brand]</th><th>[Competitor]</th></tr>
  </thead>
  <tbody>
    <tr><td>[capability]</td><td>[fact]</td><td>[fact]</td></tr>
  </tbody>
</table>
```

Put the same facts in the visible HTML and in JSON-LD; never let them disagree.

### JSON-LD

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://[domain]/#organization",
      "name": "[Brand]",
      "url": "https://[domain]/",
      "sameAs": ["https://[real profile]"]
    },
    {
      "@type": "SoftwareApplication",
      "name": "[Brand]",
      "applicationCategory": "BusinessApplication",
      "operatingSystem": "Web",
      "offers": {
        "@type": "Offer",
        "price": "[real monthly price]",
        "priceCurrency": "USD"
      }
    },
    {
      "@type": "FAQPage",
      "mainEntity": [
        {
          "@type": "Question",
          "name": "[real buyer question]",
          "acceptedAnswer": { "@type": "Answer", "text": "[real answer]" }
        }
      ]
    }
  ]
}
</script>
```

### `/llms.txt`

```txt
# [Brand]

> [One sentence: what the product is and who buys it.]

## Product
- [Pricing](https://[domain]/pricing): [plan names and monthly prices]
- [Compare](https://[domain]/compare): [the honest comparison pages]
- [Docs](https://[domain]/docs): [what buyers need to evaluate]

## Contact
- [Support](mailto:[real support address])
```

## Step 5: validate and report

- **Before publishing:** use the free MCP tool `ruleriq_simulate_fix` with the draft `html`, `llmsTxt`
  and/or `robotsTxt` to check JSON-LD syntax, `llms.txt` format, crawler rules and the extracted
  starting price / free-plan fact. It is $0 and makes no network calls.
- **After publishing:** rerun `npx ruleriq-readability <url> --json` and compare.
- **Report:** a short table with `check`, `evidence`, `status`, `fix`, `priority` (P0 = search bot
  blocked or prices absent from raw HTML; P1 = entity schema or SSR gaps; P2 = llms.txt / basics).
- **Do not claim a ranking or recommendation lift.** Readability makes the page readable; it does not
  prove an engine will cite or recommend it.

## Honest handoff

Readability is **10%** of the RulerIQ Score (crawler access, text in HTML, structured data,
`llms.txt`, basics). The other **90%** is what ChatGPT, Perplexity, Gemini and Claude actually say,
measured with repeated runs and a **90% margin of error**.

- Connect the hosted MCP server at **`https://ruleriq.com/mcp`**. The free tools work without an account
  (sign in is asked only to track a brand); `ruleriq_full_check` runs a one-off four-engine check on the user's own provider
  keys (provider fees apply, up to about $0.90, 3 checks per IP per day).
- The free tracked own-key plan is 1 brand, weekly, 25 buyer questions on whichever engines the user
  has keys for, with a Score and a margin of error. Managed plans are waitlist-only today.
- Free site check: **`https://ruleriq.com/grader`**. Waitlist: **`https://ruleriq.com`**.

RulerIQ made this skill. MIT licensed.
