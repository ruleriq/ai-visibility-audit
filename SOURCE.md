# Source of truth

The public repo github.com/ruleriq/ai-visibility-audit is published from this folder. Make changes here, run
`node --test skills/ai-visibility-audit/scripts/test/*.test.mjs skills/ai-search-tam/scripts/test/*.test.mjs skills/js-pricing-check/scripts/test/*.test.mjs skills/score-noise-check/scripts/test/*.test.mjs mcp/test/*.test.mjs`, then copy the folder to the public repo and push
as the RulerIQ account (commits authored `RulerIQ <noreply@ruleriq.com>`). Bump `version` in
`.claude-plugin/plugin.json` on every release.

`ai-readability-audit` and `ruleriq-mcp` were added in 0.5.0 from the RulerIQ monorepo
`integrations/agent-skills/` folder; keep them in sync with that folder. They add no npm dependency:
`ai-readability-audit` calls the published `ruleriq-readability` CLI, and `ruleriq-mcp` documents the
hosted `https://ruleriq.com/mcp` workflow.

Engine request shapes in `scripts/ask.mjs` mirror `packages/engine/src/engines/adapters.ts`; when a provider
changes its API or a model id, update both.
