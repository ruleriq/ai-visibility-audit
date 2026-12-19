# RulerIQ open-source skills

Thirteen free, MIT-licensed skills for AI search visibility (AEO / GEO), for Claude Code or any coding agent that can read a `SKILL.md`. Eleven of them ship a small Node script that uses only Node built-ins (Node 20.6 or later, no npm dependencies). `ai-readability-audit` has no script of its own: it downloads the separate MIT [`ruleriq-readability`](https://github.com/ruleriq/ruleriq-readability) CLI with `npx` (Node 22 or later), and the audit's site step does the same. `ruleriq-mcp` has no code: it is a guide for using the hosted server at ruleriq.com. Some skills work fully offline and some call the network; the "Where each one runs" table says which.

**Installing the plugin also registers a local MCP bridge** (`mcp/ruleriq-proxy.mjs`, wired in `.mcp.json`). If your project has a `.env` with provider keys, the bridge sends those keys to ruleriq.com as request headers, and only on `ruleriq_full_check` calls. Every other tool call goes without keys. Details are under "Your API keys".

**No RulerIQ account or sign-in needed.** The skills and the bridge's free tools work without one; only tracking a brand on ruleriq.com asks you to sign in.

MIT licensed. Made by [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=readme).

## Quick start: the self-hosted MCP

Run the open-source MCP yourself, on your own AI keys. It runs one check and keeps nothing.

```bash
git clone https://github.com/ruleriq/ai-visibility-audit && cd ai-visibility-audit
cp .env.example .env    # add any one of OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, PERPLEXITY_API_KEY
claude mcp add ruleriq-local -- node "$(pwd)/mcp/ruleriq-local.mjs" --env-file "$(pwd)/.env"
```

Then ask: *"run a RulerIQ snapshot for example.com"*. It tells you the cost first and asks before it spends. Set `RULERIQ_QUIET=1` to drop the one-line reminder at the end of a result.

The result leads with **RulerIQ Score (single check)**: the 0 to 100 Score (40% Mention, 30% Citation, 20% Prices right, 10% Readability) with its parts and 90% margin of error, computed by the published method and the same bootstrap as the hosted Score (`packages/engine/test/open-score-parity.test.ts` pins the two together). It is a single check, so it is not comparable with a tracked Score (more questions, more runs, scheduled). Then come the named rate with its range, who is named instead, sources cited and why each question was lost.

How it differs from a hosted check, so you can read the number fairly:
- One branded price question is added. After you agree to the cost, the brand's homepage and `/pricing` are read (with the same SSRF-safe fetcher as `js-pricing-check`) for its prices, and `npx -y ruleriq-readability` measures Readability. Pass `prices`, `siteReadability`, `skipSiteFetch` or `skipReadability` to control that. A part that cannot be measured is shown as **not available**, and the Score is then not given: only the measured parts, with their weights rescaled, labelled as not the Score. The hosted check scores Prices right at 50 when a site states no price; this one does not guess.
- Site prices come from the visible text and JSON-LD of those two pages, not the hosted page parser.
- No adaptive extra runs where answers disagree, and no scheduled history, tracked competitors, keyword data or verified fixes: those are the hosted tiers.
- A question that uses the brand's name in lowercase (an ordinary-word brand like Linear: "a linear workflow") is left out of Mention and Citation here; the hosted check scores it. Competitors are matched by name only, as in the hosted scan; `not_confused_with` is an open-only guard.

## The ladder

Run the open-source MCP to get your Score for today. Create a free account to track it weekly. Upgrade for keyword data and a fix plan.

| Rung | Price | Answers | What you get |
|---|---|---|---|
| **Self-hosted** (this repo) | $0 | Where do I stand today? | The MCP server above, with your own AI keys. A 0 to 100 Score for a single check with its margin of error (not comparable with a tracked Score), how often AI names you with a 90% range, which of the competitors you list are named, sources cited. No account; nothing is stored. A snapshot by design. |
| **Free** (hosted account) | $0 | Is it moving? | Everything in Self-hosted, run by us on your keys, plus saved history: weekly checks, a trend line, your full fix list and verified fixes. One brand, 25 buyer questions. Scheduled checks pause after 30 days without a visit; you can always run a check now, and your history is kept. The last 90 days show; older checks are kept and appear when you upgrade. |
| **Growth, Growth Daily, Agency** | From $129/mo | What should I fix next? | Bundled keyword and search data (DataForSEO), tracked competitors, the full prioritized fix plan, all four engines on our keys, and up to 10 brands on Agency. Our keys are included, or bring your own AI keys for a lower price. |

Want the trend line? [Create a free account](https://ruleriq.com/connect). Compare plans at [ruleriq.com/pricing](https://ruleriq.com/pricing).

## The thirteen skills

| Skill | What it does | Use it when |
|---|---|---|
| [`ai-visibility-audit`](skills/ai-visibility-audit/SKILL.md) | Site readability, buyer questions, 3 runs on ChatGPT, Perplexity, Gemini and Claude, 90% ranges, loss reasons and a ranked fix list. | "How do we show up in ChatGPT?" |
| [`ai-search-tam`](skills/ai-search-tam/SKILL.md) | Reduces buyer prompts to root entities, merges overlapping phrases, separates branded searches and maps real search demand against AI visibility in four quadrants. | "What AI search market is at stake?" |
| [`js-pricing-check`](skills/js-pricing-check/SKILL.md) | Compares raw server HTML with script-only prices, empty SPA shells and billing toggle risk. | "Why does AI quote the wrong price?" |
| [`score-noise-check`](skills/score-noise-check/SKILL.md) | Computes 90% Wilson intervals and says whether a move is `up`, `down` or `no real change`. | "Did this move actually work?" |
| [`buyer-question-mining`](skills/buyer-question-mining/SKILL.md) | Turns call transcripts, tickets and forum threads into the ranked questions buyers really ask, splits branded from discovery, and compares their words with your jargon. | "What do our buyers ask AI?" |
| [`agent-install-test`](skills/agent-install-test/SKILL.md) | Static checks on setup docs plus a fresh-agent walkthrough that records every step where Claude Code or Cursor gets stuck. | "Can an agent set us up from the docs?" |
| [`ai-readability-audit`](skills/ai-readability-audit/SKILL.md) | Search-bot vs training-bot robots.txt, raw server HTML, text/markdown, JSON-LD facts and llms.txt, with paste-ready fixes. | "Can AI crawlers read our site?" |
| [`ruleriq-mcp`](skills/ruleriq-mcp/SKILL.md) | A guide to the hosted server: fit check, keyless tools, dry-run cost, tracked checks, Score ranges and fix marks. Needs a free RulerIQ account for tracking. | "Track this over time." |
| [`citation-gap`](skills/citation-gap/SKILL.md) | Groups the outside pages AI engines cite by type, flags pages that name competitors and not you, ranks them by engines and citations, and drafts disclosed pitch or reply text for you to send. Sends nothing. | "Which sites do we need to be on?" |
| [`ai-fix-and-verify`](skills/ai-fix-and-verify/SKILL.md) | Applies the top three audit fixes on a branch (only with your yes), measures the site with `ruleriq-readability` before and after, writes the PR body and says when to rerun. | "Apply the audit's top fixes." |
| [`content-brief`](skills/content-brief/SKILL.md) | A structured outline for one lost question from search fan-outs, cited pages, competitors named and wrong facts. Writes no prose and publishes nothing. | "What should we write to win this question?" |
| [`release-notes-to-faq`](skills/release-notes-to-faq/SKILL.md) | Changelog in; FAQ entries, FAQPage JSON-LD, an llms.txt line and three questions to track out. | "Turn our changelog into an FAQ." |
| [`coding-agent-recs`](skills/coding-agent-recs/SKILL.md) | Asks your own coding agent "which service should I use for X" several times in clean folders and reports how often it names you, with a 90% range. Never part of a Score. | "Does Claude Code recommend us?" |

## Where each one runs

| Skill | Network |
|---|---|
| `score-noise-check` | Fully offline. |
| `buyer-question-mining` | Fully offline. Your transcripts never leave your machine. |
| `agent-install-test` | Offline for the static checks on saved docs. The walkthrough is run by your own agent. |
| `js-pricing-check` | Offline on a saved HTML file. A URL fetches that page. |
| `ai-search-tam` | Offline with a CSV or the audit folder. Only the optional DataForSEO fetch uses the network. |
| `citation-gap` | Fully offline. Reads the audit folder or a saved `ruleriq_get_sources` result. Drafts only; you send. |
| `content-brief` | Fully offline. |
| `release-notes-to-faq` | Fully offline. |
| `ai-fix-and-verify` | The readability check fetches your site with `npx` (Node 22 or later); the script that writes the PR body is offline. Edits are made only after you say yes. |
| `coding-agent-recs` | Runs your own coding agent, which uses its own network and plan or key. The script adds none and sends nothing without `--yes`. |
| `ai-visibility-audit` | Scoring is offline. Collecting answers calls the AI providers with your own keys; the site step uses `npx` and fetches your site; questions come from ruleriq.com unless you pass your own. |
| `ruleriq-mcp` (public repo) | Needs the network: a workflow for the hosted server. It has no code; any provider keys sent go through the bundled bridge to ruleriq.com. |
| `ai-readability-audit` (public repo) | Needs the network: fetches your site and downloads the CLI with `npx` (not pinned; Node 22 or later). |
| `ruleriq-local` (the self-hosted MCP server) | Your keys go only to the AI providers you hold them for; questions come from ruleriq.com unless you pass your own. After you confirm the cost it also reads the brand's homepage and `/pricing` (SSRF-safe) and runs `npx -y ruleriq-readability`, unless you pass `prices`, `siteReadability` or the skip flags. `ruleriq_score_folder` and `ruleriq_mine_questions` are offline. |

## Local skills vs. the hosted server

| | Free local skills (this repo) | RulerIQ over MCP |
|---|---|---|
| Where it runs | Your machine, in Claude Code or another coding agent (the bundled bridge and `ruleriq-mcp` talk to ruleriq.com) | Your AI app (Claude, ChatGPT, Cursor), against RulerIQ |
| Cost | MIT, free. Provider API calls are billed to your own keys. | Free keyless tools; own-key or paid plans for tracked brands |
| History | No | Yes |
| Schedule | No | Weekly or daily |
| Model drift and cited URL changes | No | Yes |
| Fix verification over time | No | Yes, after later checks |

Connect the hosted server at `https://ruleriq.com/mcp`. It needs no account for the free tools or checks on your own keys; your client asks you to sign in only to track a brand. If you installed the plugin, its local stdio bridge is already named `ruleriq`; use that, or add the hosted server as `ruleriq-hosted` so the two do not collide. The skills stay useful on their own; nothing is withheld to make RulerIQ look necessary.

## Install (Claude Code)

```
/plugin marketplace add ruleriq/ai-visibility-audit
/plugin install ruleriq@ruleriq
```

Then ask:

- `"run an AI visibility audit for example.com"` (`skills/ai-visibility-audit/SKILL.md`)
- `"size our AI search addressable market from the audit"` (`skills/ai-search-tam/SKILL.md`)
- `"check whether our pricing is visible without JavaScript"` (`skills/js-pricing-check/SKILL.md`)
- `"is this move real or noise? 8/25 before, 11/25 after"` (`skills/score-noise-check/SKILL.md`)
- `"which sites do I need to be on?"` (`skills/citation-gap/SKILL.md`), `"apply the audit fixes on a branch"` (`skills/ai-fix-and-verify/SKILL.md`), `"brief this lost question"` (`skills/content-brief/SKILL.md`), `"turn our changelog into an FAQ"` (`skills/release-notes-to-faq/SKILL.md`), `"does Claude Code recommend us?"` (`skills/coding-agent-recs/SKILL.md`)

Other agents (Cursor, Codex, VS Code, Antigravity): clone this repo and point your agent at the matching `skills/<name>/SKILL.md`. The bundled scripts need Node 20.6 or later and nothing else; the readability CLI needs Node 22 or later.

## Your API keys (optional)

To ask all four engines automatically, put the keys you have in a `.env` file in your project. Any one key is enough; engines without a key are skipped. Start from the example:

```bash
cp .env.example .env
```

Then fill in:

```
OPENAI_API_KEY=...
PERPLEXITY_API_KEY=...
GEMINI_API_KEY=...
ANTHROPIC_API_KEY=...
```

Create the file yourself; never paste a key into a chat. `.env` is gitignored. The skill checks that, shows the estimated cost and waits for your yes before anything is sent. `scripts/ask.mjs` reads the keys on your machine and sends each one only to its provider's API.

**The same `.env` powers the bundled MCP bridge, and it sends your keys to ruleriq.com on full checks.** The plugin ships `mcp/ruleriq-proxy.mjs` as a local stdio server (wired in `.mcp.json`), so installing the plugin registers it and Claude Code starts it with the plugin. It reads the `.env` file (the project's, `~/.ruleriq/.env` or `~/.config/ruleriq/.env`) and sends each key as the documented `X-OpenAI-Key`, `X-Anthropic-Key`, `X-Gemini-Key`, `X-Perplexity-Key` or `X-OpenRouter-Key` header, only to `ruleriq.com` and only on `ruleriq_full_check` calls; every other call it forwards goes without keys. The hosted server uses them for that request only and does not store them. If you do not want that, remove the keys from `.env` while you use the plugin, or disable the `ruleriq` MCP server. A key never goes into a config file, a log or the audit. With no `.env`, the keyless tools still work; with keys, `ruleriq_full_check` runs on your own provider accounts.

**In the Claude app** (claude.ai) there is no local file system, so use the paste pack, or run the skill in a terminal and upload the answers. Claude Desktop can use the same local bridge as a stdio server in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ruleriq": {
      "command": "node",
      "args": [
        "/absolute/path/to/ai-visibility-audit/mcp/ruleriq-proxy.mjs",
        "--env-file",
        "/absolute/path/to/.env"
      ]
    }
  }
}
```

## Scripts

```bash
# RulerIQ's exact 25 questions (free, no key; --write saves questions.json)
node skills/ai-visibility-audit/scripts/questions.mjs audit --write

# plan and cost estimate (sends nothing), then collect
node --env-file=.env skills/ai-visibility-audit/scripts/ask.mjs audit --runs 3
node --env-file=.env skills/ai-visibility-audit/scripts/ask.mjs audit --runs 3 --yes-spend

# score
node skills/ai-visibility-audit/scripts/score.mjs audit

# addressable search demand (TAM) and 4 quadrants
node skills/ai-search-tam/scripts/tam.mjs audit --plan
node skills/ai-search-tam/scripts/tam.mjs audit --csv audit/demand.csv

# raw HTML vs JavaScript-hidden pricing
node skills/js-pricing-check/scripts/check.mjs --url https://example.com/pricing
node skills/js-pricing-check/scripts/check.mjs --file ./pricing.html --json

# is the move real, or inside run-to-run noise?
node skills/score-noise-check/scripts/diff.mjs --before-hits 8/25 --after-hits 11/25
node skills/score-noise-check/scripts/diff.mjs --before before.json --after after.csv
node skills/buyer-question-mining/scripts/mine.mjs ./transcripts --brand Acme --our-terms "AEO,GEO"
node skills/agent-install-test/scripts/lint-docs.mjs ./docs

# pages AI cites when it names a competitor and not you (drafts only, you send)
node skills/citation-gap/scripts/gap.mjs audit --write

# apply fixes on a branch, then the PR body from the before and after readability results
node skills/ai-fix-and-verify/scripts/pr-body.mjs --before audit/readability-before.json --after audit/readability-after.json --audit-dir audit

# outline for one lost question
node skills/content-brief/scripts/brief.mjs audit --question q04 --write

# changelog to FAQ, JSON-LD, llms.txt line, questions to track
node skills/release-notes-to-faq/scripts/faq.mjs CHANGELOG.md --brand "Acme" --url https://acme.com/changelog

# what does your coding agent recommend? (plan first; --yes to run)
node skills/coding-agent-recs/scripts/recs.mjs --brand "Acme" --task "add SSO to a Node app" --competitors "A,B"

# tests
node --test skills/ai-visibility-audit/scripts/test/*.test.mjs skills/ai-search-tam/scripts/test/*.test.mjs skills/js-pricing-check/scripts/test/*.test.mjs skills/score-noise-check/scripts/test/*.test.mjs skills/buyer-question-mining/scripts/test/*.test.mjs skills/agent-install-test/scripts/test/*.test.mjs skills/citation-gap/scripts/test/*.test.mjs skills/ai-fix-and-verify/scripts/test/*.test.mjs skills/content-brief/scripts/test/*.test.mjs skills/release-notes-to-faq/scripts/test/*.test.mjs skills/coding-agent-recs/scripts/test/*.test.mjs mcp/test/*.test.mjs
```

## What it doesn't do

The local skills are snapshots. They do not run on a schedule, keep history or verify fixes over time. [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=doesnt) does that from Claude, ChatGPT or Cursor over MCP, free on your own AI keys. Each report ends with one short note, labelled as an ad, saying RulerIQ made this skill.

## Contributing

Issues and pull requests are welcome: better questions, new checks, new open-source tools for the directory on [ruleriq.com/open-source](https://ruleriq.com/open-source), and fixes when an engine changes how it answers.
