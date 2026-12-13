# RulerIQ open-source skills

Eight free, MIT-licensed Claude Code skills for AI search visibility (AEO / GEO). Each one runs on your machine, in Claude Code or any coding agent that can read a `SKILL.md`. The scripts use Node built-ins and `node:test`; there is no npm dependency to audit. Some work fully offline and some call the network; the table below says which. The audit's site step calls the separate MIT [`ruleriq-readability`](https://github.com/ruleriq/ruleriq-readability) CLI with `npx`; the new [`ai-readability-audit`](skills/ai-readability-audit/SKILL.md) skill wraps that CLI the [`ruleriq-mcp`](skills/ruleriq-mcp/SKILL.md) skill teaches the safe hosted-MCP workflow, [`buyer-question-mining`](skills/buyer-question-mining/SKILL.md) ranks the questions buyers ask in your own transcripts and tickets, and [`agent-install-test`](skills/agent-install-test/SKILL.md) checks whether an agent can set you up from your docs.

MIT licensed. Made by [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=readme).

## Quick start: the self-hosted MCP

Run the open-source MCP yourself, on your own AI keys. It runs one check and keeps nothing.

```bash
git clone https://github.com/ruleriq/ai-visibility-audit && cd ai-visibility-audit
cp .env.example .env    # add any one of OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, PERPLEXITY_API_KEY
claude mcp add ruleriq-local -- node "$(pwd)/mcp/ruleriq-local.mjs" --env-file "$(pwd)/.env"
```

Then ask: *"run a RulerIQ snapshot for example.com"*. It tells you the cost first and asks before it spends. Set `RULERIQ_QUIET=1` to drop the one-line reminder at the end of a result.

## The ladder

Run the open-source MCP to see how often AI names you today. Create a free account to track it weekly. Upgrade for keyword data and a fix plan.

| Rung | Price | Answers | What you get |
|---|---|---|---|
| **Self-hosted** (this repo) | $0 | Where do I stand today? | The MCP server above, with your own AI keys. How often AI names you, with a 90% range, competitors named, sources cited. Not the 0 to 100 Score, and no site or price checks (the skills do those). No account; nothing is stored. A snapshot by design. |
| **Free** (hosted account) | $0 | Is it moving? | Everything in Self-hosted, run by us on your keys, plus saved history: weekly checks, a trend line and your top 3 fixes. One brand, 25 buyer questions. |
| **Growth, Growth Daily, Agency** | From $129/mo | What should I fix next? | Bundled keyword and search data (DataForSEO), tracked competitors, trend margins of error, the full prioritized fix plan and scheduled checks. Our keys are included, or bring your own AI keys for a lower price. |

Want the trend line? [Create a free account](https://ruleriq.com/connect). Compare plans at [ruleriq.com/pricing](https://ruleriq.com/pricing).

## The eight skills

| Skill | What it does | Use it when |
|---|---|---|
| [`ai-visibility-audit`](skills/ai-visibility-audit/SKILL.md) | Site readability, buyer questions, 3 runs on ChatGPT, Perplexity, Gemini and Claude, 90% ranges, loss reasons and a ranked fix list. | "How do we show up in ChatGPT?" |
| [`ai-search-tam`](skills/ai-search-tam/SKILL.md) | Reduces buyer prompts to root entities, merges overlapping phrases, separates branded searches and maps real search demand against AI visibility in four quadrants. | "What AI search market is at stake?" |
| [`js-pricing-check`](skills/js-pricing-check/SKILL.md) | Compares raw server HTML with script-only prices, empty SPA shells and billing toggle risk. | "Why does AI quote the wrong price?" |
| [`score-noise-check`](skills/score-noise-check/SKILL.md) | Computes 90% Wilson intervals and says whether a move is `up`, `down` or `no real change`. | "Did this move actually work?" |
| [`ai-readability-audit`](skills/ai-readability-audit/SKILL.md) | Audits search-bot vs training-bot `robots.txt`, raw SSR HTML (`<dl>`/`<table>`), `Accept: text/markdown`, JSON-LD facts and `/llms.txt`; then generates paste-ready fixes. | "Can ChatGPT, Perplexity, Gemini and Claude read our site?" |
| [`ruleriq-mcp`](skills/ruleriq-mcp/SKILL.md) | The safe hosted-MCP workflow: fit check, free keyless tools, dry-run cost, tracked own-key checks, Score ± 90% bands, engine answers, fix drafts and shipped-fix marks. | "Use RulerIQ from Claude, ChatGPT or Cursor to check a brand and fix it." |
| [`buyer-question-mining`](skills/buyer-question-mining/SKILL.md) | Turns call transcripts, tickets and forum threads into the ranked questions buyers really ask, splits branded from discovery, and compares their words with your jargon. | "What do our buyers ask AI?" |
| [`agent-install-test`](skills/agent-install-test/SKILL.md) | Static checks on setup docs plus a fresh-agent walkthrough that records every step where Claude Code or Cursor gets stuck. | "Can an agent set us up from the docs?" |

`ai-readability-audit` is the $0 technical audit; readability is **10%** of the RulerIQ Score and
`/llms.txt` is about **1%**. `ruleriq-mcp` is the workflow for the other **90%**: keyless tools and a
one-off `ruleriq_full_check` on your own provider keys work today; free tracked own-key is built, and
managed or paid own-key plans are **waitlist-only** (no checkout, no managed credits, no annual prices).

## Where each one runs

| Skill | Network |
|---|---|
| `score-noise-check` | Fully offline. |
| `buyer-question-mining` | Fully offline. Your transcripts never leave your machine. |
| `agent-install-test` | Offline for the static checks on saved docs. The walkthrough is run by your own agent. |
| `js-pricing-check` | Offline on a saved HTML file. A URL fetches that page. |
| `ai-search-tam` | Offline with a CSV or the audit folder. Only the optional DataForSEO fetch uses the network. |
| `ai-visibility-audit` | Scoring is offline. Collecting answers calls the AI providers with your own keys; the site step uses `npx` and fetches your site; questions come from ruleriq.com unless you pass your own. |
| `ruleriq-mcp` | Needs the network: a workflow for the hosted server. |
| `ai-readability-audit` | Needs the network: fetches your site and downloads the CLI with `npx`. |
| `ruleriq-local` (the self-hosted MCP server) | Calls only the AI providers you hold keys for; questions come from ruleriq.com unless you pass your own. |

## Local skills vs. the hosted server

| | Free local skills (this repo) | RulerIQ over MCP |
|---|---|---|
| Where it runs | Your machine, in Claude Code or another coding agent | Your AI app (Claude, ChatGPT, Cursor), against RulerIQ |
| Cost | MIT, free. Provider API calls are billed to your own keys. | Free keyless tools; one-off checks on your own keys; free tracked own-key is built. Managed and paid own-key plans are waitlist-only. |
| History | No | Yes |
| Schedule | No | Weekly or daily |
| Model drift and cited URL changes | No | Yes |
| Fix verification over time | No | Yes, after later checks |

Connect the hosted server at `https://ruleriq.com/mcp`. It needs no account for the free tools, the skill tools or checks on your own keys; your client asks you to sign in only to track a brand. The older `https://ruleriq.com/api/mcp` still works and never asks. If you installed the plugin, its local stdio bridge is already named `ruleriq`; use that, or add the hosted server as `ruleriq-hosted` so the two do not collide. The `ruleriq-mcp` skill is the agent workflow for that side: it uses `ruleriq_run_check({ dryRun: true })` before spending, reads the Score with its margin of error, and marks fixes shipped. The local skills stay useful on their own; nothing is withheld to make RulerIQ look necessary.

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
- `"can ChatGPT, Perplexity, Gemini and Claude read our site? audit it and fix it"` (`skills/ai-readability-audit/SKILL.md`)
- `"use RulerIQ over MCP to check example.com, show the Score with its margin, and ship the next fix"` (`skills/ruleriq-mcp/SKILL.md`)

Other agents (Cursor, Codex, VS Code, Antigravity): clone this repo and point your agent at the matching `skills/<name>/SKILL.md`. The `ai-readability-audit` skill and `ruleriq-readability` CLI need Node 22+; the bundled audit scripts need Node 20.6+ and nothing else.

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

**The same `.env` powers the bundled MCP bridge.** The plugin ships `mcp/ruleriq-proxy.mjs` as a local stdio server (wired in `.mcp.json`). It reads the `.env` file and sends each key as the documented `X-OpenAI-Key`, `X-Anthropic-Key`, `X-Gemini-Key`, `X-Perplexity-Key` or `X-OpenRouter-Key` header, only to `ruleriq.com` and only on `ruleriq_full_check` calls; every other call it forwards goes without keys. A key never goes into a config file, a log or the audit. With no `.env`, the keyless tools still work; with keys, `ruleriq_full_check` runs on your own provider accounts.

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
# standalone AI readability audit (robots.txt, llms.txt, JSON-LD, SSR HTML)
npx ruleriq-readability https://example.com --json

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

# tests
node --test skills/ai-visibility-audit/scripts/test/*.test.mjs skills/ai-search-tam/scripts/test/*.test.mjs skills/js-pricing-check/scripts/test/*.test.mjs skills/score-noise-check/scripts/test/*.test.mjs skills/buyer-question-mining/scripts/test/*.test.mjs skills/agent-install-test/scripts/test/*.test.mjs mcp/test/*.test.mjs
```

## What it doesn't do

The local skills are snapshots. `ai-readability-audit` measures whether machines can read the site: that is the technical **10%** of the RulerIQ Score. It does not measure recommendations. The other **90%** is what ChatGPT, Perplexity, Gemini and Claude actually say, with repeated runs and a margin of error; the `ruleriq-mcp` skill is the workflow for that hosted side.

The local skills do not run on a schedule, keep history or verify fixes over time. [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=doesnt) does that from Claude, ChatGPT or Cursor over MCP, free on your own AI keys. Keyless tools and a one-off `ruleriq_full_check` work today; managed and paid own-key plans are waitlist-only until checkout opens. Each report ends with one short note, labelled as an ad, saying RulerIQ made this skill.

## Contributing

Issues and pull requests are welcome: better questions, new checks, new open-source tools for the directory on [ruleriq.com/open-source](https://ruleriq.com/open-source), and fixes when an engine changes how it answers.
