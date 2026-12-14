---
name: ruleriq-mcp
description: "Use RulerIQ over MCP from Claude, ChatGPT, Cursor, Codex or another coding agent to measure and fix how ChatGPT, Perplexity, Gemini and Claude recommend a brand. Covers the safe workflow: honest fit check, free site and keyless tools, dry-run cost before spending, tracked own-key checks, reading the Score with its 90% margin of error, engine answers, fix drafts, claiming fixes and marking them shipped. Use when asked to run an AI visibility check, track a brand, explain whether a Score change is real, find what an engine said, or ship a fix."
license: MIT
---

# RulerIQ over MCP

RulerIQ measures how often ChatGPT, Perplexity, Gemini and Claude name, cite and correctly describe a
brand for buyer questions, with repeated runs and a **90% margin of error**. This skill is the safe
workflow for an agent using it. It is not a license to invent trends or spend the user's money.

**Rules**

- **Ask before spending.** `ruleriq_run_check` can cost provider fees or use managed quota. Call it with
  `dryRun: true` first, show the estimate, and wait for the user's yes.
- **Never put provider keys in tool arguments or chat.** Use the MCP client's headers or the RulerIQ
  keys page. `ruleriq_full_check` reads `X-OpenAI-Key`, `X-Anthropic-Key`, `X-Gemini-Key`,
  `X-Perplexity-Key`; one `X-OpenRouter-Key` can cover ChatGPT, Claude and Perplexity (not Gemini).
- **Quote RulerIQ's sentences.** Do not restate a Score change as real unless the returned sentence says
  `real change`. A move inside the band is `No real change`.
- **A marked fix is not a verified fix.** Only later checks verify. Never say "fixed" or "worked" before
  the sentences say so.
- **Managed plans are waitlist-only.** Checkout and managed AI credits are not live. Never claim they
  are, and never quote annual prices.
- **Do not auto-merge or deploy.** Apply fixes on a branch and open a PR for the user.

## Connect

One URL, `https://ruleriq.com/mcp`. You don't need an account to start:

| What you do | Account? |
|---|---|
| Free tools (`ruleriq_audit_domain`, `ruleriq_buyer_questions`, `ruleriq_generate_fix_kit`, `ruleriq_simulate_fix`, `ruleriq_fit`, `ruleriq_gsc_blindspots`) and the skill tools (`ruleriq_noise_check`, `ruleriq_pricing_visibility_check`, `ruleriq_size_search_demand`) | None |
| `ruleriq_full_check` on your own provider keys (sent as request headers, never as arguments) | None |
| Tracked brands, history, fixes, reports, write tools | Sign in (OAuth) or an access key. The client asks only when you call one of these. |

`https://ruleriq.com/api/mcp` is the older keyless address. It still works and never asks you to sign in,
for clients that can't complete sign-in.

Claude Code:

```bash
claude mcp add --transport http ruleriq https://ruleriq.com/mcp
```

The free tools work right away. Type `/mcp`, pick RulerIQ and sign in only when you want your own tracked
brands. In Claude or Cursor, add `https://ruleriq.com/mcp` as a custom connector / remote MCP server. In
ChatGPT (Plugins, Add, Add custom MCP server) set Authentication to **OAuth or no authentication** and choose
Continue without account; the default, OAuth, makes ChatGPT ask you to sign in before anything runs. There is
no key to copy for the hosted server.

**If you installed the RulerIQ plugin**, it already ships a local stdio bridge named `ruleriq` that
forwards your `.env` keys. Use that bridge, or add the hosted server under a different label so the
two do not collide:

```bash
claude mcp add --transport http ruleriq-hosted https://ruleriq.com/mcp
```

The tool names are `ruleriq_*` either way; the server label is only the local name.

**Access keys** are optional for API-style clients. A key created with **read** scope sees the read
tools; **write** scope adds the write tools (`ruleriq_mark_fix_done`, `ruleriq_claim_fix`,
`ruleriq_run_check`, `ruleriq_track_brand`, `ruleriq_set_schedule`, `ruleriq_set_competitors`,
`ruleriq_set_questions`, report links, imports). OAuth sign-in gives read and write. Keyless tools need
neither.

## What works today

This skill does not list prices, because they change. For a price, call `ruleriq_fit` (it reads the live plan
data) or send the user to [`ruleriq.com/pricing`](https://ruleriq.com/pricing). Never quote a price from memory.

| Capability | Status | Cost |
|---|---|---|
| `ruleriq_fit`, `ruleriq_audit_domain`, `ruleriq_buyer_questions`, `ruleriq_generate_fix_kit`, `ruleriq_simulate_fix`, `ruleriq_gsc_blindspots` | **Live**, no account | **$0** |
| `ruleriq_full_check` (one-off, four engines) | **Live**, no account | **Your** provider fees only (RulerIQ's accounts are never charged); `dryRun: true` shows the estimate first; **20 units per IP per day** (a standard check is 1 unit, a deep check 3); 1–3 minutes |
| Free tracked own-key plan (1 brand, weekly, 25 questions) | **Built** | **$0**; runs only on your provider keys, never on RulerIQ's accounts; requires an account. Sign-ups may be waitlist-gated. |
| Managed plans (Growth, Growth Daily, Agency; RulerIQ's keys) | **Waitlist only** | Price from `ruleriq_fit` or the pricing page; no checkout yet |
| Paid own-key plans (Growth, Agency; your keys) | **Waitlist only** | Price from `ruleriq_fit` or the pricing page; checkout is not live |

If the user asks "can I buy it", say the paid plans are on the waitlist at
[`ruleriq.com/pricing`](https://ruleriq.com/pricing) and offer the free keyless tools or the one-off
own-key check. `ruleriq_fit` may recommend a managed plan; label it **waitlist-only** in your answer.

The free tracked own-key plan is: 1 brand, weekly, 25 buyer questions on whichever of the four engines
the user has keys for, Score with a margin of error, the fix list, and the last **90 days** of history
visible. Third-party delivery (Slack, Notion, Linear, email) and managed add-ons are paid features.

## Tool map (exact names and parameters)

`brand` is optional when the account tracks one brand; it accepts a domain or an id from
`ruleriq_list_brands`. `brandId` is a required, separate argument on `ruleriq_claim_fix` and
`ruleriq_mark_fix_done`.

### Fit and free site tools

| Tool | Parameters |
|---|---|
| `ruleriq_fit` | `useCase?`, `engines?` (`chatgpt`, `perplexity`, `gemini`, `claude`, `google_ai_overviews`, `google_ai_mode`, `copilot`, `other`), `monthlyBudgetUsd?`, `team?` (`solo`, `team`, `agency`), `providerKeys?`, `brands?` |
| `ruleriq_audit_domain` | `url` (required) |
| `ruleriq_buyer_questions` | `url` (required), `competitors?` (up to 5) |
| `ruleriq_generate_fix_kit` | `url` (required) |
| `ruleriq_simulate_fix` | `html?`, `llmsTxt?`, `robotsTxt?`, `url?`, `expectedStartingPriceUsd?`, `expectedFreePlan?` |
| `ruleriq_gsc_blindspots` | `domain`, `brandName`, `queries` (each `query`, `impressions`, `clicks`, `position`) |
| `ruleriq_full_check` | `domain` (required), `category?` (≤80 chars), `competitors?` (up to 5) |

### Set up a tracked brand (write)

| Tool | Parameters |
|---|---|
| `ruleriq_setup_status` | none |
| `ruleriq_connect_keys` | `engines?` (`openai`, `anthropic`, `gemini`, `perplexity`) |
| `ruleriq_track_brand` | `domain` (required), `waitSeconds?` (0–20) |
| `ruleriq_get_profile` | `brand?` |
| `ruleriq_confirm_profile` | `brand?`, `category?`, `buyer?`, `competitors?`, `pricesUsd?`, `hasFreePlan?`, `nameMatching?` (`aliases?`, `ambiguous?`, `excludePhrases?`) |
| `ruleriq_list_brands` | none |
| `ruleriq_stop_tracking` | `brand` (required) |

### Read

| Tool | Parameters |
|---|---|
| `ruleriq_brief` | `brand?` |
| `ruleriq_get_score` | `brand?`, `engines?` (subset of `chatgpt`, `perplexity`, `gemini`, `claude`) |
| `ruleriq_get_history` | `brand?`, `from?`, `to?`, `engine?`, `question?` |
| `ruleriq_get_answers` | `brand?`, `question?`, `engine?`, `date?`, `includeClaims?` |
| `ruleriq_get_fix_list` | `brand?` |
| `ruleriq_get_next_fix` | `brand?`, `fixId?` |
| `ruleriq_get_competitors` | `brand?` |
| `ruleriq_get_questions` | `brand?` |
| `ruleriq_get_question_suggestions` | `brand?` |
| `ruleriq_get_sources` | `brand?`, `engine?`, `channel?`, `question?`, `range?` (`latest`, `30d`, `90d`, `365d`) |
| `ruleriq_get_opportunity` | `brand?` |
| `ruleriq_diagnose` | `brand?`, `question?`, `path?` |
| `ruleriq_get_attribution` | `brand?` |
| `ruleriq_get_backlink_authority` | `brand?`, `target?`, `targets?`, `includeCitedPages?` |
| `ruleriq_loop_report` | `brand?`, `days?` (7–90; default 30) |

### Check and fix (write)

| Tool | Parameters |
|---|---|
| `ruleriq_run_check` | `brand?`, `dryRun?`, `waitSeconds?` (0–90) |
| `ruleriq_check_status` | `brand?`, `jobId?` |
| `ruleriq_claim_fix` | `brandId` (required), `fixId` (required), `working` (required), `note?` (required when `working: true`, ≤200 chars) |
| `ruleriq_mark_fix_done` | `brandId` (required), `fixId` (required), `done` (required) |
| `ruleriq_set_schedule` | `brand?`, `frequency` (`weekly`, `daily`, `manual`, `default`), `weekday?` (0–6), `hour?` (0–23), `timeZone?` |
| `ruleriq_set_competitors` | `brand?`, `competitors` (array or null; Growth 3, Pro 5, Agency 10) |
| `ruleriq_set_questions` | `brand?`, `questions` (array or null; paid 20 of 25, or 40 of 50 on paid own-key; free 0) |
| `ruleriq_create_report_link` | `brand?`, `preparedBy?` (Agency only) |
| `ruleriq_list_report_links` | none |
| `ruleriq_import_crawler_logs` | `brand?`, `logText` (≤500 KB) |
| `ruleriq_import_ga4_csv` | `brand?`, `csvText` (≤1 MB) |

The server lists only the tools the caller is authorized for. If a tool is missing, it is a scope issue,
not a missing feature: sign in when the client asks (or use a write-scoped key).

## Safe workflow

### 1. Fit first

Call `ruleriq_fit` when the user asks whether RulerIQ is right. Quote `fit`, `reasons`, `notAFitIf` and
`alternatives` as they are. If `fit` is `poor`, stop selling and name the alternative. Never hide a
`notAFitIf` line.

### 2. Free check, no account

```text
ruleriq_audit_domain({ url: "acme.com" })
ruleriq_buyer_questions({ url: "acme.com", competitors: ["Globex"] })
ruleriq_generate_fix_kit({ url: "acme.com" })
```

`ruleriq_audit_domain` returns Site readability, the facts found and paste-ready fixes; it does **not**
query the engines and returns **no Score**. `ruleriq_buyer_questions` returns the exact 25 questions a
tracked check asks. `ruleriq_generate_fix_kit` returns FAQ HTML, a comparison table, JSON-LD and
`llms.txt`. Use `ruleriq_simulate_fix` to validate a draft before publishing. `ruleriq_gsc_blindspots`
takes Search Console queries you paste in; it makes no network calls and returns AI mention and
citation rates as **0**, not measured — never present those zeros as a real rate.

### 3. One-off Score on the user's keys

`ruleriq_full_check` needs no RulerIQ account, but it sends four engines' questions to the user's
provider accounts. Before calling it:

1. Confirm the user has at least one provider key in the MCP client's **headers** (not chat, not
   arguments).
2. Call it with `dryRun: true` first and tell the user the estimate it returns and the cap it stops at (a deep
   check costs more). It takes 1–3 minutes and is billed only to their own provider keys.
3. Never echo a key. If the key is missing, show the setup at
   [`ruleriq.com/docs/mcp`](https://ruleriq.com/docs/mcp).

The result is a real Score with its margin of error, per-engine and per-question rates, wrong prices,
cited pages, AI search fanouts and a fix kit. Quote its sentences.

### 4. Track a brand (free on the user's keys when available)

1. `ruleriq_setup_status` — see what is already configured. Do this first.
2. If nothing is tracked: `ruleriq_track_brand({ domain, waitSeconds: 20 })` (write; ask first). It
   returns the suggested profile when ready.
3. Show the profile to the user. Correct it with `ruleriq_confirm_profile`; ask before writing. The
   first check waits for confirmation (or runs on the suggestion after 24 hours).
4. For keys: `ruleriq_connect_keys` and give the user the returned link. **Never** ask for a key in
   chat or accept one as an argument.
5. Before a check: `ruleriq_run_check({ brand, dryRun: true })`. Show the estimated cost, engines and
   quota. Ask. Then `ruleriq_run_check({ brand, waitSeconds: 90 })` or queue it and poll
   `ruleriq_check_status({ brand, jobId })`.
6. Read the result with `ruleriq_brief({ brand })` first. It is one small result: Score ± band, verdict,
   trend, three fixes, share of voice, next tool.

### 5. Read it honestly

- **Score** is 0–100 with a margin of error. Always show `Score ± band`.
- **Week over week:** `No real change` means the move is inside the combined run-to-run noise.
  `Real change, up/down` means it beat the band. Never upgrade "No real change" into a trend.
- **Trend:** needs at least **4 weekly checks**. `Steady: no clear direction over N weeks` is a real
  answer, not a failure.
- **Use the code's words:** trend `steady` → `Steady: …`; a move inside the band → `No real change`; a
  move that beats it → `real change`; a fix after later checks → `verified`. Do not say "Confirmed"
  unless the returned sentence itself says it.
- **Daily plans** pool a **7-day rolling** Score and ask each question once a day. Do not describe
  day-to-day movement as a real change; `rollingWindow` says when this applies.
- **Validation:** `ruleriq_get_score` returns `validation`. Quote it: the Score is validated against
  the logged-out ChatGPT and Perplexity apps at the stated agreement; Gemini and Claude apps are not
  validated. Do not imply otherwise.
- **What an engine said:** `ruleriq_get_answers({ includeClaims: true })` returns a bounded excerpt
  (≈400 characters) around the brand mention with the answer's cited URLs. Use it to correct a wrong
  fact, not to quote the whole answer.

### 6. Ship a fix

1. `ruleriq_get_fix_list` — every item with its status (`open`, `improving`, `verified`, `regressed`,
   `no_change`, `not_enough_data`) and a sentence.
2. `ruleriq_get_next_fix` — the next unclaimed item with plain steps, a draft and an `agentPrompt` for
   a coding agent. `[Bracketed]` gaps are facts RulerIQ does not know: fill them from the live site or
   ask the user. **Never invent them.**
3. `ruleriq_claim_fix({ brandId, fixId, working: true, note: "Cursor, PR #42" })` so teammates and
   other agents skip it.
4. Apply the change in the user's repo on a branch, following the `agentPrompt`. Open a PR for review;
   never merge or deploy without the user's approval.
5. Once it is live: `ruleriq_mark_fix_done({ brandId, fixId, done: true })`. This is the same as the
   Mark done button in the app. It does **not** mean verified.
6. Later checks verify it after at least two full checks. Use `ruleriq_loop_report` for a shipped /
   worked / didn't move / came back summary with markdown.

For a wrong price, the draft compares the engine's exact claim with the site's confirmed facts. Fix
the visible SSR HTML **and** the JSON-LD; do not "fix" it by deleting the price. For a citation gap,
use the cited URL and the outreach note, not an invented page.

## Failure handling

- Missing account / key: the tool returns a sentence with the fix URL. Show the URL; do not retry in a
  loop.
- Write tool missing: the key is read-only. Ask the user to sign in through the client's prompt or create a
  write-scoped key; never try to bypass it.
- Structured error: failed results include `structuredContent.error { code, retryable, fixUrl }`. Retry
  only when `retryable` is true, and show `fixUrl`.
- A check that fails an engine may be discarded rather than saved; say that, not "the Score dropped".
- `ruleriq_fit` and `ruleriq_audit_domain` make no network calls or spend; they are safe defaults.

## What not to say

- "Managed tracking is live." It is waitlist-only.
- "You can check out now." Checkout is not live.
- "The Score went up" when the sentence says `No real change`.
- "The fix is verified" before later checks say `verified`.
- "RulerIQ measures Copilot / Google AI Overviews in the Score." The Score is ChatGPT, Perplexity,
  Gemini and Claude; AI Overviews and AI Mode are observed separately when live, never inside the
  Score.
- "`/llms.txt` will get you cited." It is about 1% of the Score.

Docs: [`ruleriq.com/docs/mcp`](https://ruleriq.com/docs/mcp) · Method:
[`ruleriq.com/methodology`](https://ruleriq.com/methodology) · Plans:
[`ruleriq.com/pricing`](https://ruleriq.com/pricing).

RulerIQ made this skill. MIT licensed.
