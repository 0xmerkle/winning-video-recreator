# winning-video-recreator: rules for Claude Code

This repo is a Claude Code plugin with one skill and no project code. SPEC.md is the source of truth, README.md covers setup, and docs/ has the notes from building the old pipeline.

## Hard rules

- **Agent first.** Don't add scripts or app code. A new step goes in a skill as instructions for the agent, using the Apify MCP server for web data. The old TypeScript CLI is in `archive/cli-pipeline-2026-12-07.tar.gz` for reference only.
- **Secrets.** Never read, print or grep `.env*` files or credential stores. The Sume key is the `SUME_API_KEY` environment variable and is never echoed.
- **No git commits** unless the user asks.
- **No posting** to TikTok or anywhere else. Posting is manual.
- **Wording.** These are organic videos. Don't call them "ads" in names, copy, prompts or docs.
- **Recreation.** Copy the format, not the footage. New words, new AI people, no original footage or audio in the output or sent to Sume.
- **Spend.** Apify and Sume cost money. Skills show the cost and wait for the user's OK before paid Sume calls. Don't raise spend limits without the user saying so.
- **Creator videos** stay in gitignored folders (`runs/`, `remakes/`) and are only used for analysis.

## Editing the skills

- `skills/copy-video-format/SKILL.md`, with its details in `skills/copy-video-format/references/`. Finding videos isn't part of the plugin: the user picks them.
- Keep each SKILL.md under 500 lines. Move detail into `references/`.
- Write in plain short sentences with real lists. Check Actor inputs with the Apify MCP server's `fetch-actor-details` before naming fields.
- Validate with `claude plugin validate .` and load the plugin locally with `claude --plugin-dir .`.
