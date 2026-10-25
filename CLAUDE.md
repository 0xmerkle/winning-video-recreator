# winning-video-recreator: rules for Claude Code

SPEC.md is the source of truth. README.md covers usage. docs/api-notes.md has the external API facts, and docs/notes.md has the design decisions.

## Hard rules

- **Secrets**: never read, print, cat or grep any `.env*` file or credential store (`~/.apify`, keychains, etc.). Secrets reach the code only through env vars loaded from `.env.local` by `src/lib/env.ts`. To check what's configured, run `npm run wvr -- status` (it prints set/missing, never values).
- **No git commits** unless the user asks.
- **No posting**: never upload or post to TikTok, Instagram or any other platform. Posting is manual and out of scope.
- **Wording**: these are organic videos. Don't call them "ads" in names, copy, prompts or docs.
- **Recreation rules** (SPEC "Recreation"): copy the format closely (hook pattern, beat order, pacing, shot composition, on-screen text style, look). Write the script in new words for the user's product. Use new AI presenters, never the original creator's likeness. Never pass creator frames or source media to Higgsfield (`assertAllowedReference` enforces this; don't weaken it). No original footage or audio in the output.
- **Spend**: Apify, OpenRouter (Claude), TwelveLabs and Higgsfield cost money. Before a real run, check `budget.*` and `scrape.maxChargeUsdPerRun` in the config. Prefer `render.mode=mock`, then `draft`, and only render `final` when asked. Don't raise budget caps without the user's say-so.
- **Screen recordings** in `product.screenRecordings` must be the user's own footage (`assertOwnFootage`). Never point one at a downloaded creator video.
- **Creator videos** stay in gitignored `runs/` and are only used for analysis. Don't copy them into tracked folders.

## Code

- TypeScript ESM, Node 22. Run `npm run check` (tsc + vitest) after changes.
- The core is a library (`src/index.ts`); `src/cli.ts` is a thin wrapper. Keep it that way so a Next.js UI can sit on top.
- Stages talk only through files in `runs/<runId>/`. A stage must be re-runnable on its own.
- All analyzers return `BreakdownSchema` (`src/analyzers/schema.ts`). Change the schema in one place.
- Claude calls go through `src/lib/claude.ts`, which calls OpenRouter's chat completions API (`OPENROUTER_API_KEY`, model `anthropic/claude-opus-5.5`, strict `json_schema` output validated with Zod). There's no Anthropic key in this project.
- Higgsfield calls go through `src/render/higgsfield.ts`. Model request bodies live in `src/render/models.ts`; check the model's doc page (docs/api-notes.md) before adding fields.
