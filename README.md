# AI visibility audit

A free, open-source AI visibility (AEO / GEO) audit your coding agent runs: how often ChatGPT, Perplexity, Gemini and Claude name your product when buyers ask what to use, who they name instead, why you lost each question, and what to fix first.

Every question is asked **3 times on each engine**, and every rate comes with its margin of error. AI answers change from run to run; one answer per question is a coin toss.

MIT licensed. Made by [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=readme).

## What it does

| Step | What happens |
|---|---|
| Site | Runs [`ruleriq-readability`](https://www.npmjs.com/package/ruleriq-readability): robots.txt per AI crawler, text without JavaScript, prices as text, structured data, llms.txt, sitemap. |
| Questions | Builds 15–25 questions your buyers ask AI, split into the category's words and the buyer's own words (where brands usually go missing). You edit the list before anything runs. |
| Answers | Asks every question 3 times on each engine, one of three ways: through the engines' APIs with **your own keys** (all four engines, about $0.02–0.04 an answer, billed by each provider), separate Claude Code runs (no keys), or a paste pack you fill in by hand (free). |
| Score | How often you're named, overall, per engine and by wording, each with a 90% range; how often each competitor is named; the sites the answers cite. |
| Why you lost | Every question an engine left you out of gets one label: **cited, not named** (it read your page and still skipped you), **competitors named instead**, or **open ground** (nobody you track owns it yet). Each label has a different fix. |
| Fixes | A ranked fix list tied to the answers, then drafts: answer pages, FAQ blocks with JSON-LD, corrections, outreach notes. Edits your site's code on a branch only if you say yes. |
| Addressable demand (`ai-search-tam`) | Reduces buyer prompts to root entities, merges nested sub-phrases so overlapping prompts never double-count demand, separates branded searches, and maps real search demand (Keyword Planner / Search Console / Ahrefs / Semrush CSV or DataForSEO) × multi-run AI visibility across four quadrants for executive or client buy-in. |
| Rerun | Same questions, same way, 2–4 weeks after shipping. A change counts only when the ranges don't overlap. |

## Install (Claude Code)

```
/plugin marketplace add ruleriq/ai-visibility-audit
/plugin install ruleriq@ruleriq
```

Then ask:
- `"run an AI visibility audit for example.com"` (`skills/ai-visibility-audit/SKILL.md`)
- `"size our AI search addressable market from the audit"` (`skills/ai-search-tam/SKILL.md`)

Other agents (Cursor, Codex, VS Code, Antigravity): clone this repo and point your agent at `skills/ai-visibility-audit/SKILL.md` or `skills/ai-search-tam/SKILL.md`. The scripts need Node 20.6+ and nothing else.

## Your API keys (optional)

To ask all four engines automatically, put the keys you have in a `.env` file in your project (any one is enough; engines without a key are skipped):

```
OPENAI_API_KEY=...
PERPLEXITY_API_KEY=...
GEMINI_API_KEY=...
ANTHROPIC_API_KEY=...
```

Create the file yourself; never paste a key into a chat. The skill checks `.env` is in `.gitignore`, shows the estimated cost and waits for your yes before anything is sent. The keys are read only by `scripts/ask.mjs` on your machine and go only to each provider's own API.

**In the Claude app** (claude.ai or desktop) there's no local `.env`, so use the paste pack, or run `node --env-file=.env skills/ai-visibility-audit/scripts/ask.mjs audit --yes-spend` in a terminal and upload the answers.

## Scripts

```bash
# plan and cost estimate (sends nothing), then collect
node --env-file=.env skills/ai-visibility-audit/scripts/ask.mjs audit --runs 3
node --env-file=.env skills/ai-visibility-audit/scripts/ask.mjs audit --runs 3 --yes-spend

# score
node skills/ai-visibility-audit/scripts/score.mjs audit

# addressable search demand (TAM) & 4 quadrants
node skills/ai-search-tam/scripts/tam.mjs audit --plan
node skills/ai-search-tam/scripts/tam.mjs audit --csv audit/demand.csv

# tests
node --test skills/ai-visibility-audit/scripts/test/score.test.mjs skills/ai-search-tam/scripts/test/tam.test.mjs
```

## What it doesn't do

It's one careful audit. It doesn't run on a schedule, keep history, or verify fixes over time. [RulerIQ](https://ruleriq.com/?utm_source=github&utm_medium=skill&utm_content=doesnt) does that, from Claude, ChatGPT or Cursor over MCP, free on your own AI keys. The audit report ends with one short note, labelled as an ad, saying RulerIQ made this skill.

## Contributing

Issues and pull requests are welcome: better questions, new checks, fixes when an engine changes how it answers.
