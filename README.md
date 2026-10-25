# winning-video-recreator

Find short-form videos that are already working on organic TikTok and Instagram Reels for products like yours (TikTok Shop products, mobile apps). Work out why they work, then recreate the format for your own product with Higgsfield.

Videos come in two ways: **accounts** you track (scraped and ranked), or **links** you pick by hand (a format you found or tried yourself). For apps, shots of the app use **real screen recordings** instead of generated footage.

```
accounts you pick ─► scrape (Apify) ─► rank ─► download top N ─► analyze ─► recreate script + shot list ─► render (Higgsfield) ─► final.mp4
                                                                  (Claude / TwelveLabs)   (Claude)            (ffmpeg stitch + text)
```

Each selected video gets its own folder with:

- `breakdown.md`: why it works (hook, beats with timestamps, every shot's framing, camera, setting and text, pacing, voice, CTA)
- `script.md` and `shotlist.json`: the format adapted to your product, in new words, with a new AI presenter
- `final.mp4`: the rendered 9:16 video with on-screen text burned in

Posting is manual. Nothing is ever posted automatically.

## Setup

Requirements: Node 22+, ffmpeg and ffprobe on your PATH.

```bash
npm install
cp .env.example .env.local   # then fill in the keys you have
npm run wvr -- status        # shows which keys are set (never their values)
```

| Key | Needed for | Without it |
|---|---|---|
| `APIFY_TOKEN` | scraping TikTok / IG | use `--fixtures` |
| `OPENROUTER_API_KEY` | Claude via OpenRouter: `claude-frames` analyzer, script writer | stub analyzer / stub writer |
| `TWELVELABS_API_KEY` | `twelvelabs` analyzer, `npm run tl` | — |
| `HF_API_KEY` (`<key id>:<key secret>`) | `render.mode` draft/final | `render.mode=mock` |

Secrets are loaded only from `.env.local` (gitignored) or the environment.

## Quick start

```bash
# Whole pipeline on the bundled fixtures, no keys needed (stub analysis + mock render):
npm run demo

# Real run: edit config/example.json (accounts + your product), then
npm run wvr -- all -c config/example.json

# Recreate specific videos you found, for the product in a config:
npm run wvr -- link https://www.tiktok.com/@someone/video/123 -c config/tenk.json --note "the hook is a fake argument"
```

Results land in `runs/<runId>/`. Start with `summary.md`, then `rank/ranked.md`.

## Commands

```bash
npm run wvr -- all       -c <config>                 # everything, no approval steps
npm run wvr -- link <url> [url...] -c <config> [--note "why it works"]   # new run with only these videos
npm run wvr -- scrape    -c <config>                 # starts a new run
npm run wvr -- rank      [-r <runId>]                # each stage defaults to the latest run
npm run wvr -- download  [-r <runId>]
npm run wvr -- analyze   [-r <runId>] [--analyzer claude-frames|twelvelabs|stub] [--only tiktok:123]
npm run wvr -- recreate  [-r <runId>] [--writer claude|stub]
npm run wvr -- render    [-r <runId>] [--mode mock|draft|final]
npm run wvr -- all -r <runId> --from analyze         # resume a run from a stage
npm run wvr -- summary   [-r <runId>]
npm run wvr -- watch -w config/watchlist.example.json   # every config in a watchlist, one total cap
npm run tl -- analyze --file <video.mp4> [--out x.json]        # TwelveLabs breakdown, shared schema
npm run tl -- ask --file <video.mp4> --prompt "What is said in the first 3 seconds?"
npm run check                                        # typecheck + tests
```

Typical render loop: run `all` in `mock` mode, read the scripts, then `render --mode draft` (480p, cheap), review, then `render --mode final`. Shots whose request didn't change are reused, not regenerated. After `wvr qa` fails, `wvr fix -r <run> --mode draft` rewrites only the flagged shots from QA's fix hints (backing up the old shot list) and prints what a re-render of just those would cost. It never renders.

## Config

See `config/example.json` (a mobile app) and `config/example-tiktok-shop.json` (a physical product). Every field is validated by `src/config.ts`; missing fields get defaults.

- `accounts`: `[{ platform: "tiktok" | "instagram", handle }]`. Pick accounts that keep winning with one format while promoting the same product as yours or a similar one.
- `links`: videos picked by hand, as URLs or `{ url, note }`. A config needs at least one account or link. Picked videos skip the ranking filters, the outlier floor and `topN`: they are always recreated, unless already recreated for this product. The note goes to the script writer. TikTok links use the TikTok scraper's `postURLs`; Instagram links use `apify/instagram-scraper` (`scrape.instagramPostActor`), because the reel scraper only takes profiles.
- `scrape`: videos per account, sorting, subtitles/transcripts, skip pinned/paid posts, per-run Apify spend cap, or `fixtures` to skip Apify.
- `product`: name, type, description, key benefits, audience, niche, image URLs or local paths (used as Higgsfield references), brand voice, CTA, forbidden claims, and `screenRecordings` (below).
- `product.screenRecordings`: `[{ id, path, description, startSeconds? }]`, real clips of your app. The writer gets each id, its description and its usable length, and sets `screenRecording` on any shot that shows the app full-frame. Render then uses that clip instead of calling Higgsfield, in every mode, so it costs nothing. The clip is cropped to 9:16, muted and trimmed to the shot, and a shot is never longer than its clip. Recordings must be local files outside `runs/`. Missing files are skipped with a warning, and those beats are generated instead. See `assets/tenk/screens/README.md` for what to record.
- `ranking.weights`: views, likes, comments, shares, likeCommentRatio, shareCommentRatio, engagementRate, outlier. Also `normalizeWithin` (all | platform | account), `minViews`, `maxAgeDays`, duration limits, `minOutlier` (only select videos at least this many times the account's median views) and `skipRecreated` (default true: skip videos already recreated for this product).
- `topN`: how many top videos to recreate.
- `analyzer`: auto | claude-frames | twelvelabs | stub. `auto` picks TwelveLabs when its key is set, because Pegasus hears the audio.
- `render`: `mode` mock | draft | final, `model` wan-3.0 (default) | seedance-2.5 | kling-3.0-std, draft/final resolution, native audio, presenter reference, concurrency, timeouts.
- `budget`: `maxUsdPerRun`, `maxUsdPerVideo` (Higgsfield), the fallback per-second price table, and the image price.

## Tracking accounts over time

`state/recreated.json` (gitignored, outside `runs/`) records every video that got a real draft or final render, per product. Later runs skip those videos at selection, so a weekly run only pays for new winners. Set `ranking.minOutlier` (3 is a good start) so a quiet week selects nothing instead of recreating ordinary videos. Mock renders are never recorded.

A watchlist runs several configs (each one: tracked accounts plus the product to recreate for) under one total cap:

```json
{ "maxUsdTotal": 10, "configs": ["config/bloom-tiktok-shop.json"] }
```

`npm run wvr -- watch -w <watchlist.json>` starts a fresh run per config. Each run's Higgsfield cap is clamped to what's left of `maxUsdTotal`, after holding back $0.25 + $0.25 × topN for scraping, analysis and scripts. Once the cap is used up, the remaining configs are skipped. The report lands in `state/watch/<stamp>.md`.

## How ranking works

For each video: views, likes, comments, shares, like:comment, share:comment, engagement rate ((likes + comments + shares) ÷ followers, or ÷ views when followers are unknown), and **outlier score** (views ÷ the account's median views). Counts are log-compressed. Each feature becomes a 0–1 percentile within its group (by default per platform, so TikTok views and IG plays aren't compared directly). The score is the weighted mean ×100, and features a source doesn't expose (IG shares without the add-on) drop out of the mean. Outlier score has the highest default weight. A video doing 6x its account's usual numbers says more about the format than a big account's average post. The same video cross-posted to both platforms is selected only once.

## Configs

- `config/example.json`: a language-learning app (fictional), tracked accounts.
- `config/example-tiktok-shop.json`, `config/bloom-tiktok-shop.json`: physical products.
- `config/tenk.json`: tenk, Michael's workout tracker. It has eight screen recordings to record into `assets/tenk/screens/`, and four tracked gym-app accounts whose handles are **unverified**: check them on TikTok and Instagram before a real scrape.

## Recreation rules

These are enforced in prompts and, where possible, in code:

1. **Copy the format closely**: same hook pattern, beat order, pacing (shot count and durations), shot composition, on-screen text style and overall look.
2. **New words**: the script is adapted to your product, close in structure and tone, never copied word for word.
3. **New AI presenters**: never the original creator's likeness. Creator frames are never sent as references. `assertAllowedReference` rejects TikTok/Instagram/Apify-hosted media and anything inside `runs/` (downloads, extracted frames). Only your product images and a generated presenter still are used.
4. **No original footage or audio** in the output. The only real footage allowed is your own screen recordings (`assertOwnFootage` rejects URLs and anything in `runs/`). Source videos are downloaded only for analysis, are gitignored, and never enter the render.
5. **Label it**: add the platform's AI-generated content label when you post. Each script ends with a reminder.

## Costs (rough, October 2026)

| Step | Cost |
|---|---|
| Apify TikTok scrape | ~$0.003/video + $0.001 video download (+$0.04/min if transcription is on) |
| Apify IG reels | ~$0.0023/reel (+$0.006 shares add-on) + one profile lookup |
| Claude Opus 5.5 analysis | ~36 frames + transcript, about $0.10–0.30 per video |
| Claude script | about $0.05–0.15 per video |
| TwelveLabs Pegasus | per video-minute; logged as a rough estimate |
| Higgsfield Wan 3.0 (default) | API price (from `/estimate`, 2026-10-21): $0.05/s at 480p, $0.10/s at 720p, $0.20/s at 1080p. 2 s minimum per shot, so a 33 s video is about $1.65 as a 480p draft, $3.30 at 720p, $6.60 at 1080p |
| Higgsfield Seedance 2.5 | ~$0.144/s at 720p list sale price, roughly half that at 480p. An 8-shot, 20 s video is billed for at least 4 s per shot, so ~32 s ≈ $2.20 as a 480p draft, ~$4.60 at 720p, more at 1080p |

Every run writes `costs.json`. Higgsfield entries use the `/estimate` endpoint when available, otherwise the config table. Spend is capped by `budget.maxUsdPerRun` and `budget.maxUsdPerVideo`, and Apify runs by `scrape.maxChargeUsdPerRun`.

## Using it from Claude Code

`CLAUDE.md` holds the project rules, and `.claude/skills/winning-video-recreator/SKILL.md` describes how to drive the pipeline: pick accounts, edit config, run stages, review outputs, iterate on renders.

## Library use

`src/index.ts` exports the config schema, the run context, each stage, the ranking functions, the schemas and the Higgsfield client. A Next.js app can call `createRun(config)`, then `runStage(ctx, 'rank')` etc., and read the JSON artifacts.

## Limitations (v0)

- Claude can't hear audio. Without platform subtitles, `claude-frames` infers voice from visuals only. Use `scrape.transcribe: true` (paid) or the `twelvelabs` analyzer, which listens.
- Seedance has a 4 s minimum per request, so fast-cut formats pay for footage that gets trimmed. Wan 3.0 (the default) goes down to 2 s.
- Text overlay styling uses two looks (outline, or white box) chosen from the breakdown's text-style description. Custom fonts and animated text aren't supported.
- Voiceover relies on model-native audio from prompt dialogue. Voice consistency across shots isn't guaranteed. A separate TTS track is a seam, not implemented.
- Music: model audio only. We never reuse the original sound. Add licensed music yourself.
- IG `videoUrl`s expire, so download right after scraping (the `all` command does).
- The Kling adapter is text-to-video only (references ignored).
- The live Claude, TwelveLabs and Higgsfield paths compile and are unit-tested against a fake Higgsfield server, but haven't been run against the real services yet (keys pending).

## Next steps

- Record the tenk screen recordings, verify the tenk account handles, and do a first real `link` run.
- Read picked links from a shared queue (a Notion database) so an always-on agent can run `link` on new rows.

- Sources: **Meta Ad Library** (reuse the `apify/facebook-ads-scraper` flow from the reference project) and **TikTok Creative Center** top videos.
- Discovery: hashtag/keyword search (the TikTok scraper's `hashtags` / `searchQueries`, the IG hashtag scraper) to find winning accounts automatically.
- Kling 3.0 multi-shot adapter (up to 6 cuts per request) to stop paying for trimmed seconds.
- Optional TTS voiceover track plus music bed.
- TwelveLabs Marengo search ("interrogate this video") as a tool.
- **Next.js + shadcn/ui** front end on top of `src/index.ts`: config form, ranked table, breakdown/script viewer, render queue with cost meter.
