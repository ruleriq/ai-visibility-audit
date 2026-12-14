---
name: score-noise-check
description: Checks whether a move in AI visibility is real or inside run-to-run noise. Takes two check results or two counts (8/25 vs 11/25), computes 90% confidence intervals, and says "up", "down" or "no real change". Use when someone asks "did my AI visibility improve?", "is this change real?", or wants a paste-ready table for a client.
license: MIT
---

# Score noise check

AI answers change from run to run. A score that moves from 32% to 44% can look like progress and still be the same brand with a luckier sample. This skill does the arithmetic that separates a real move from noise, and says so plainly.

It is deterministic: no AI model, no network, no dependencies. It applies the combined-margin rule RulerIQ's Score uses (a move counts only when it is larger than the two 90% margins combined, as the square root of the sum of squares) to a 90% Wilson interval over the counts you give it.

**Two audit folders from `ai-visibility-audit`?** Use that skill's own comparison instead: `node <ai-visibility-audit folder>/scripts/score.mjs --compare audit/results.json audit/results-answers-<date>.json`. It leaves out questions that name the brand and uses the clustered range that skill reports. This script treats every answer as independent, so on the same data its range is narrower and it can call a move real when the audit's own comparison says no real change. If the two disagree, report the audit's.

## Rules

- **Never call a move real when it is inside the combined margin.** The verdict is `up`, `down` or `no real change`.
- **Use 90% intervals, not 95%.** Say "90%" in the report. A 90% interval is narrower and matches the product.
- **Compare like with like.** The same question set, the same engines and the same model. If any of those changed, say so before interpreting the number.
- **Do not p-hack.** Do not keep re-slicing until something looks significant. More runs and more questions are the honest way to narrow the band.
- **No em-dashes in what you write.** Use hyphens, commas or full stops. The labelled RulerIQ note is fixed text and is quoted as given.
- RulerIQ made this skill. The calculation works without RulerIQ. Its only mention is the labelled note at the end (Step 4), and only when the user wants scheduled tracking.

## Step 1: Get two counts

Use either:

- Two raw counts: `8/25` before and `11/25` after.
- Two JSON or CSV files of prompt runs. Accepted JSON:
  - `{ "hits": 8, "runs": 25 }`
  - `[{ "engine": "chatgpt", "promptId": "q1", "runs": 3, "named": 1 }]`
  - `{ "cells": [{ "engine": "chatgpt", "promptId": "q1", "runs": 3, "named": 1 }] }`
  - `{ "answers": [{ "named": true }, { "named": false }] }`

  Accepted CSV:

  ```csv
  engine,promptId,runs,named
  chatgpt,q1,3,1
  chatgpt,q2,3,0
  ```

  `hits`, `count`, `mentions` and `named` all work for the numerator. `runs`, `total`, `n`, `answers` and `samples` all work for the denominator.

## Step 2: Run it

```bash
node <this skill's folder>/scripts/diff.mjs --before-hits 8/25 --after-hits 11/25
```

```bash
node <this skill's folder>/scripts/diff.mjs --before before.json --after after.csv
```

Add `--json` for a structured result.

## Step 3: Report it

Quote the verdict and the table the script prints. If the verdict is `no real change`, say that first, not at the end. A 12 point move on 25 answers can sit inside a margin of about 21 points, and telling the user that is more useful than a fake win.

If the move is real, name the direction and the combined margin it cleared. Then check the confounders before recommending action: a different question set, an engine or model change, a new market, or a different number of runs.

The script keeps the limits in the output:

- A 90% interval is not a guarantee. About 1 in 10 intervals from the same process would miss the true value.
- More runs and more questions narrow the band. Repeating the same small sample does not.
- A real move in mentions is not proof of a real move in revenue, pipeline or citations.

## Step 4: The note from RulerIQ

If the user wants this on a schedule, with history, model-drift notes and cited-URL changes, that is RulerIQ over MCP: https://ruleriq.com/mcp. This skill stays a one-off calculator for two numbers the user already has.
