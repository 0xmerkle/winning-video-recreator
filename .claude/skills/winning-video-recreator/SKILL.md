---
name: winning-video-recreator
description: Run and steer the winning-video-recreator pipeline. It scrapes chosen TikTok and Instagram Reels accounts with Apify, ranks which organic videos are winning, breaks down the top ones (Claude frames or TwelveLabs), writes an adapted script and shot list for the user's product, and renders it with Higgsfield (mock, draft or final). Use when the user wants to find what's working for products like theirs, analyze a winning short-form video, recreate a format for their product, or re-render or tweak a run.
---

# Driving winning-video-recreator

The project root holds `SPEC.md` (source of truth), `CLAUDE.md` (rules) and `README.md` (usage). Follow CLAUDE.md, especially: never read `.env*`, never post anything, don't call these videos "ads", and keep to the recreation rules.

## 1. Check setup
```bash
npm run wvr -- status   # which keys are set (set/missing only) + latest run
```
Without `APIFY_TOKEN`, use `--fixtures fixtures/duolingo.videos.json`. Without `OPENROUTER_API_KEY` or `TWELVELABS_API_KEY`, analysis and writing fall back to stubs. Without the Higgsfield keys, only `--mode mock` renders.

## 2. Write the config
Copy `config/example.json` to `config/<name>.json` and fill in:
- `accounts`: 2–5 accounts that keep winning with one format while promoting a product like the user's. Ask the user for them if they didn't give any.
- `product`: name, description, keyBenefits, audience, niche, images (public URLs or local paths), cta, forbiddenClaims. Ask for anything missing. Never invent product claims.
- `topN`, `render.mode` (start with `mock`), `budget`.
Then validate: `npm run wvr -- validate -c config/<name>.json`

## 3. Run
```bash
npm run wvr -- all -c config/<name>.json            # full pipeline, no approval steps
```
Or stage by stage (each re-runnable on the latest run, or on `-r <runId>`):
`scrape` → `rank` → `download` → `analyze` → `recreate` → `render`.
Resume with `npm run wvr -- all -r <runId> --from analyze`.

## 4. Review and report back
Inside `runs/<runId>/`:
- `summary.md`: selected videos, output links, spend
- `rank/ranked.md`: full table with score, ratios, engagement rate and outlier score. Explain why #1 won, with numbers.
- `videos/<id>/breakdown.md`: summarize the hook pattern, beat order, pacing and why it works
- `videos/<id>/script.md` and `shotlist.json`: check them against the recreation rules (new words, new presenter, same structure, no invented claims)
- `videos/<id>/final.mp4`: the render. Mock mode shows placeholder cards plus the exact requests in `render/mock/manifest.json`, with an estimated draft cost.

## 5. Iterate
- Change weights in `ranking.weights` → `npm run wvr -- rank -r <id>` → then download, analyze, recreate, render.
- Edit `shotlist.json` by hand (prompts, lines, text), then re-run `render`. Shots with unchanged requests are reused.
- Cheap preview: `npm run wvr -- render -r <id> --mode draft` (480p). Final only when the user asks: `--mode final`.
- Dig into one video with TwelveLabs, which hears the audio:
  `npm run tl -- ask --file runs/<id>/download/<video>.mp4 --prompt "List every on-screen text with timestamps"`
  `npm run tl -- analyze --file <video.mp4> --out /tmp/b.json` (same schema as `breakdown.json`)

## Costs
Before any real (non-mock) render, tell the user the estimate (mock mode logs it; see `costs.json`) and the caps in `budget`. Don't raise caps without asking.

## Don't
- Pass anything from `runs/` (downloads, frames) or TikTok/IG URLs to Higgsfield. The code refuses, and you shouldn't try to work around it.
- Describe or prompt for the original creator's look, name or voice.
- Commit to git or post to social platforms.
