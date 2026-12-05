# Source of truth

The public repo github.com/ruleriq/ai-visibility-audit is published from this folder. Make changes here, run
`node --test skills/ai-visibility-audit/scripts/test/score.test.mjs skills/ai-visibility-audit/scripts/test/ask-claude.test.mjs skills/ai-search-tam/scripts/test/tam.test.mjs`, then copy the folder to the public repo and push
as the RulerIQ account (commits authored `RulerIQ <noreply@ruleriq.com>`). Bump `version` in
`.claude-plugin/plugin.json` on every release.

Engine request shapes in `scripts/ask.mjs` mirror `packages/engine/src/engines/adapters.ts`; when a provider
changes its API or a model id, update both.
