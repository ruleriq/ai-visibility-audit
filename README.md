# RulerIQ open-source skills

Four free, MIT-licensed Claude Code skills for AI search visibility (AEO / GEO). Each one runs on your machine, in Claude Code or any coding agent that can read a `SKILL.md`. The scripts use Node built-ins and `node:test`; there is no npm dependency to audit. The audit's site step calls the separate MIT [`ruleriq-readability`](https://github.com/ruleriq/ruleriq-readability) CLI with `npx`.

MIT licensed. Made by [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=readme).

## The four skills

| Skill | What it does | Use it when |
|---|---|---|
| [`ai-visibility-audit`](skills/ai-visibility-audit/SKILL.md) | Site readability, buyer questions, 3 runs on ChatGPT, Perplexity, Gemini and Claude, 90% ranges, loss reasons and a ranked fix list. | "How do we show up in ChatGPT?" |
| [`ai-search-tam`](skills/ai-search-tam/SKILL.md) | Reduces buyer prompts to root entities, merges overlapping phrases, separates branded searches and maps real search demand against AI visibility in four quadrants. | "What AI search market is at stake?" |
| [`js-pricing-check`](skills/js-pricing-check/SKILL.md) | Compares raw server HTML with script-only prices, empty SPA shells and billing toggle risk. | "Why does AI quote the wrong price?" |
| [`score-noise-check`](skills/score-noise-check/SKILL.md) | Computes 90% Wilson intervals and says whether a move is `up`, `down` or `no real change`. | "Did this move actually work?" |

## Free local skills vs. RulerIQ over MCP

| | Free local skills (this repo) | RulerIQ over MCP |
|---|---|---|
| Where it runs | Your machine, in Claude Code or another coding agent | Your AI app (Claude, ChatGPT, Cursor), against RulerIQ |
| Cost | MIT, free. Provider API calls are billed to your own keys. | Free keyless tools; own-key or paid plans for tracked brands |
| History | No | Yes |
| Schedule | No | Weekly or daily |
| Model drift and cited URL changes | No | Yes |
| Fix verification over time | No | Yes, after later checks |

Connect the hosted server at `https://ruleriq.com/mcp`. The skills stay useful on their own; nothing is withheld to make RulerIQ look necessary.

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

Other agents (Cursor, Codex, VS Code, Antigravity): clone this repo and point your agent at the matching `skills/<name>/SKILL.md`. The scripts need Node 20.6 or later and nothing else.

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

**The same `.env` powers the bundled MCP bridge.** The plugin ships `mcp/ruleriq-proxy.mjs` as a local stdio server (wired in `.mcp.json`). It reads the `.env` file and sends each key as the documented `X-OpenAI-Key`, `X-Anthropic-Key`, `X-Gemini-Key`, `X-Perplexity-Key` or `X-OpenRouter-Key` header, only to `ruleriq.com`. A key never goes into a config file, a log or the audit. With no `.env`, the keyless tools still work; with keys, `ruleriq_full_check` runs on your own provider accounts.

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

# tests
node --test skills/ai-visibility-audit/scripts/test/*.test.mjs skills/ai-search-tam/scripts/test/*.test.mjs skills/js-pricing-check/scripts/test/*.test.mjs skills/score-noise-check/scripts/test/*.test.mjs mcp/test/*.test.mjs
```

## What it doesn't do

The local skills are snapshots. They do not run on a schedule, keep history or verify fixes over time. [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=doesnt) does that from Claude, ChatGPT or Cursor over MCP, free on your own AI keys. Each report ends with one short note, labelled as an ad, saying RulerIQ made this skill.

## Contributing

Issues and pull requests are welcome: better questions, new checks, new open-source tools for the directory on [ruleriq.com/open-source](https://ruleriq.com/open-source), and fixes when an engine changes how it answers.
