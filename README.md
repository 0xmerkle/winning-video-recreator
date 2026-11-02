# winning-video-recreator

Find short-form videos that are already working on organic TikTok and Instagram Reels for products like yours (TikTok Shop products, mobile apps). Work out why they work, then recreate the format for your own product with Higgsfield.

```
accounts you pick ─► scrape (Apify) ─► rank ─► download top N ─► analyze ─► recreate script + shot list ─► storyboard + render (Sume: Wan 3.0 or Seedance 2.5) ─► final.mp4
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
| `SUME_API_KEY` | `render.provider: sume` (the default), `render.mode: live` | `render.mode=mock` |
| `HF_API_KEY` (`<key id>:<key secret>`) | `render.provider: higgsfield`, `render.mode: live` | `render.mode=mock` |

Secrets are loaded only from `.env.local` (gitignored) or the environment.

## Quick start

```bash
# Whole pipeline on the bundled fixtures, no keys needed (stub analysis + mock render):
npm run demo

# Real run: edit config/example.json (accounts + your product), then
npm run wvr -- all -c config/example.json
```

Results land in `runs/<runId>/`. Start with `summary.md`, then `rank/ranked.md`.

## Commands

```bash
npm run wvr -- all       -c <config>                 # everything, no approval steps
npm run wvr -- copy <url> [url...] -c <config>       # recreate specific TikTok/Instagram videos for the config's product (no ranking floor)
npm run wvr -- scrape    -c <config>                 # starts a new run
npm run wvr -- rank      [-r <runId>]                # each stage defaults to the latest run
npm run wvr -- download  [-r <runId>]
npm run wvr -- analyze   [-r <runId>] [--analyzer claude-frames|twelvelabs|stub] [--only tiktok:123]
npm run wvr -- recreate  [-r <runId>] [--writer claude|stub]
npm run wvr -- render    [-r <runId>] [--mode mock|live] [--model wan-3.0|seedance-2.5] [--resolution 480p|720p|1080p]
npm run wvr -- all -r <runId> --from analyze         # resume a run from a stage
npm run wvr -- summary   [-r <runId>]
npm run wvr -- review    [-r <runId>] [--only <videoId>]   # frames every 0.5s on labeled sheets + local Whisper transcript, for Claude Code to analyze
npm run wvr -- import-breakdown -r <runId> --only <videoId> --file breakdown.json   # validate + store a breakdown written in Claude Code
npm run wvr -- watch -w config/watchlist.example.json   # every config in a watchlist, one total cap
npm run tl -- analyze --file <video.mp4> [--out x.json]        # TwelveLabs breakdown, shared schema
npm run tl -- ask --file <video.mp4> --prompt "What is said in the first 3 seconds?"
npm run check                                        # typecheck + tests
```

Render loop: run `render --mode mock` to read the exact keyframe and shot prompts and the cost estimate, then `render --mode live`. To try another model, add `--model seedance-2.5`: each model/resolution renders into its own `render/<model>-<resolution>/` folder, the storyboard (set still, keyframes, cast stills) is shared, and `final.mp4` is the latest render. Shots whose request didn't change are reused, not regenerated.

## Config

See `config/example.json` (a mobile app) and `config/example-tiktok-shop.json` (a physical product). Every field is validated by `src/config.ts`; missing fields get defaults.

- `accounts`: `[{ platform: "tiktok" | "instagram", handle }]`. Pick accounts that keep winning with one format while promoting the same product as yours or a similar one.
- `scrape`: videos per account, sorting, subtitles/transcripts, skip pinned/paid posts, per-run Apify spend cap, or `fixtures` to skip Apify.
- `product`: name, type, description, key benefits, audience, niche, image URLs or local paths (used as Higgsfield references), brand voice, CTA, forbidden claims.
- `ranking.weights`: views, likes, comments, shares, likeCommentRatio, shareCommentRatio, engagementRate, outlier. Also `normalizeWithin` (all | platform | account), `minViews`, `maxAgeDays`, duration limits, `minOutlier` (only select videos at least this many times the account's median views) and `skipRecreated` (default true: skip videos already recreated for this product).
- `topN`: how many top videos to recreate.
- `analyzer`: auto | claude-frames | twelvelabs | stub. `auto` picks TwelveLabs when its key is set, because Pegasus hears the audio.
- `render`: `mode` mock | live, `provider` sume (default) | higgsfield, `model` wan-3.0 (default) | seedance-2.5 | kling-3.0-std (Higgsfield only), `resolution` 480p | 720p (default) | 1080p, `storyboard` (default true, Sume only), `keyframeModel` (default nano-banana-2.1), native audio, presenter reference, concurrency, timeouts.
- `budget`: `maxUsdPerRun`, `maxUsdPerVideo` (Higgsfield), the fallback per-second price table, and the image price.

## Tracking accounts over time

`state/recreated.json` (gitignored, outside `runs/`) records every video that got a live render, per product. Later runs skip those videos at selection, so a weekly run only pays for new winners. Set `ranking.minOutlier` (3 is a good start) so a quiet week selects nothing instead of recreating ordinary videos. Mock renders are never recorded.

A watchlist runs several configs (each one: tracked accounts plus the product to recreate for) under one total cap:

```json
{ "maxUsdTotal": 10, "configs": ["config/bloom-tiktok-shop.json"] }
```

`npm run wvr -- watch -w <watchlist.json>` starts a fresh run per config. Each run's Higgsfield cap is clamped to what's left of `maxUsdTotal`, after holding back $0.25 + $0.25 × topN for scraping, analysis and scripts. Once the cap is used up, the remaining configs are skipped. The report lands in `state/watch/<stamp>.md`.

## How ranking works

For each video: views, likes, comments, shares, like:comment, share:comment, engagement rate ((likes + comments + shares) ÷ followers, or ÷ views when followers are unknown), and **outlier score** (views ÷ the account's median views). Counts are log-compressed. Each feature becomes a 0–1 percentile within its group (by default per platform, so TikTok views and IG plays aren't compared directly). The score is the weighted mean ×100, and features a source doesn't expose (IG shares without the add-on) drop out of the mean. Outlier score has the highest default weight. A video doing 6x its account's usual numbers says more about the format than a big account's average post. The same video cross-posted to both platforms is selected only once.

## Recreation rules

These are enforced in prompts and, where possible, in code:

1. **Copy the format closely**: same hook pattern, beat order, pacing (shot count and durations), shot composition, on-screen text style and overall look.
2. **New words**: the script is adapted to your product, close in structure and tone, never copied word for word.
3. **New AI presenters**: never the original creator's likeness. Creator frames are never sent as references. `assertAllowedReference` rejects TikTok/Instagram/Apify-hosted media and anything inside `runs/` (downloads, extracted frames). Only your product images and a generated presenter still are used.
4. **No original footage or audio** in the output. Source videos are downloaded only for analysis, are gitignored, and never enter the render.
5. **Label it**: add the platform's AI-generated content label when you post. Each script ends with a reminder.

## Costs (rough, October 2026)

| Step | Cost |
|---|---|
| Apify TikTok scrape | ~$0.003/video + $0.001 video download (+$0.04/min if transcription is on) |
| Apify IG reels | ~$0.0023/reel (+$0.006 shares add-on) + one profile lookup |
| Claude Opus 5.5 analysis | ~36 frames + transcript, about $0.10–0.30 per video |
| Claude script | about $0.05–0.15 per video |
| TwelveLabs Pegasus | per video-minute; logged as a rough estimate |
| Wan 3.0 on Sume (default) | $0.05 / $0.10 / $0.20 per second at 480p / 720p / 1080p, 2 s minimum per shot. A 33 s video at 720p ≈ $3.30 |
| Seedance 2.5 on Sume | $0.1028 / $0.2312 / $0.5686 per second, 4 s minimum per shot. A 33 s video at 720p ≈ $8 |
| Storyboard stills | set still + one keyframe per shot (Nano Banana 2.1, $0.034 each) + cast stills (Seedream 5.0 Lite, $0.034 each): about $0.35 for a 7-shot video, shared across models |
| On Higgsfield instead | Wan the same price; Seedance 2.5 about twice Sume's |

Every run writes `costs.json`. Prices come from the config table (`budget.usdPerSecond`, Sume's list prices); on Higgsfield the `/estimate` endpoint wins when it answers. Spend is capped by `budget.maxUsdPerRun` and `budget.maxUsdPerVideo`, and Apify runs by `scrape.maxChargeUsdPerRun`.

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

- Sources: **Meta Ad Library** (reuse the `apify/facebook-ads-scraper` flow from the reference project) and **TikTok Creative Center** top videos.
- Discovery: hashtag/keyword search (the TikTok scraper's `hashtags` / `searchQueries`, the IG hashtag scraper) to find winning accounts automatically.
- Kling 3.0 multi-shot adapter (up to 6 cuts per request) to stop paying for trimmed seconds.
- Optional TTS voiceover track plus music bed.
- TwelveLabs Marengo search ("interrogate this video") as a tool.
- **Next.js + shadcn/ui** front end on top of `src/index.ts`: config form, ranked table, breakdown/script viewer, render queue with cost meter.
