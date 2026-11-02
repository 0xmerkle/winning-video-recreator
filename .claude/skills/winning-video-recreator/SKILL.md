---
name: winning-video-recreator
description: Find the short-form videos that are outperforming on a brand's or creator's TikTok and Instagram Reels, break down why they work, and recreate the format for a product with new AI presenters (Apify scrape, TwelveLabs analysis, Claude script, Wan 3.0 or Seedance 2.5 render via Sume). Use when someone wants to know what's working on organic social for a product like theirs, analyze a winning TikTok or Reel, remake a viral format for their product, or re-render or tweak an earlier run. Also use when they hand over a TikTok Shop store, a brand handle, or a product listing and ask for videos like the ones that are winning.
---

# Winning video recreator

Input: a few accounts that keep winning with a format, plus the product to promote.
Output per top video: a breakdown of why it works, a new script and shot list, and a rendered 9:16 video with new AI presenters.

```
Apify scrape → rank outliers → download → TwelveLabs breakdown → Claude script → storyboard (set still, a keyframe per shot) → Wan 3.0 or Seedance 2.5 animates each keyframe (Sume) → stitched final.mp4
```

Work from the project root (`winning-video-recreator/`). `SPEC.md` is the source of truth, `CLAUDE.md` has the rules, `README.md` has every command and config field.

## Rules (always)

- **Format, not footage.** Copy the hook pattern, beat order, pacing, framing and text style. Write new words, use new AI presenters, and never pass the original video, its frames or its audio to Higgsfield. The code enforces this; don't work around it.
- **Organic videos.** Don't call them "ads" anywhere: names, scripts, captions, your report.
- **Real claims only.** Product benefits come from the product's own listing or the user. Never invent claims.
- **Secrets.** Never open `.env*`. Check keys with `npm run wvr -- status` (prints set/missing only).
- **Money.** Every non-mock run spends real money. State the estimate before rendering, stay inside `budget.*`, and never raise a cap without the user saying so.
- **Nothing gets posted.** Posting is manual. Remind the user to add the platform's AI-generated content label.

## 1. Check setup

```bash
npm run wvr -- status
```

These should say `set`: `APIFY_TOKEN`, `OPENROUTER_API_KEY` (Claude via OpenRouter), `TWELVELABS_API_KEY`, and `SUME_API_KEY` for the default render provider. `HF_API_KEY` (`<key id>:<key secret>`) is only needed with `render.provider: higgsfield`.

## Copying one specific video

When the user hands over a TikTok or Instagram video URL ("copy this one"), skip the account scrape and ranking:

```bash
npm run wvr -- copy <url> [more urls] -c config/<name>.json --mode mock   # scrape just that post, analyze, write, mock render
```

The config supplies only the product, caps and render settings; its accounts are ignored. The video is recreated even if it's below the outlier floor or was recreated before. For the best script, run `review` and write the breakdown yourself (step 5) before `recreate`, then render `--mode live` once the user OKs the cost.

## 2. Pin down the accounts

Ask for 1–5 accounts that keep winning with one format. If the user gives a brand, a store link or a product page, find the brand's handles yourself, then **verify them before spending anything else**:

- Brands often use different handles per platform. Bloom Nutrition is `@bloom` on TikTok and `@bloomsupps` on Instagram; `@bloomnutrition` (TikTok) is a dead account and `@bloom` (Instagram) is someone else.
- After the scrape (step 4), check that each account returned recent videos with real view counts. One video from 2020 or reels from years ago means the wrong account.

## 3. Pin down the product

- Pull the facts from the listing (TikTok Shop store/product page, Amazon, the brand site). For a store with many products, pick one with the user, or default to the most visual best-seller.
- Save one clean packshot under `assets/<brand>/` (jpg or png) and reference that local path. It gets uploaded once per run and reused.
- Put anything the script must avoid in `forbiddenClaims`. For supplements and drinks, block health, metabolism, weight and mood claims even when the label mentions them.

## 4. Write the config and scrape

Copy `config/bloom-tiktok-shop.json` (a worked example) to `config/<name>.json` and edit it:

| Field | Set it to |
|---|---|
| `accounts` | the verified handles from step 2 |
| `scrape.skipPaid` | `true` for brand accounts. Boosted posts win on paid reach (Bloom's #1 TikTok was a 7-second boosted "join our live" clip) |
| `product` | facts and packshot from step 3 |
| `ranking.minOutlier` | `3`, so only videos at 3x or more of the account's median get picked. Without it, once the real winners are done, the next pick can be an ordinary video (Bloom's would have been 0.8x) |
| `topN` | 1–3 videos to recreate |
| `analyzer` | `twelvelabs` (it hears the audio; Claude-on-frames can't) |
| `render` | `{ "mode": "live", "provider": "sume", "model": "wan-3.0", "resolution": "720p", "storyboard": true }`. Switch with `"model": "seedance-2.5"` (about 2.3x Wan's price) or `--model` on the command line. No draft phase |
| `budget.maxUsdPerVideo` | video length × the model's per-second price at your resolution + $0.40 for stills (a 33 s video: Wan 720p ≈ $3.70, Seedance 720p ≈ $8.30) |
| `budget.maxUsdPerRun` | `maxUsdPerVideo` × `topN` |

```bash
npm run wvr -- validate -c config/<name>.json
npm run wvr -- scrape -c config/<name>.json      # starts a new run, ~1 min, ~$0.20
npm run wvr -- rank                               # reuses the run's config
```

Read the ranking before going further. Check the accounts returned recent videos (step 2), then tell the user what got selected and why, with numbers: views, and the outlier score (views ÷ the account's median). For example: "#1 did 1.6M views, 23x what @bloomsupps usually gets."

## 5. Analyze, write, storyboard and render

**Two ways to analyze.** TwelveLabs (`"analyzer": "twelvelabs"`) runs unattended, so use it in `watch` and scheduled runs. When you're in the session, the frame-by-frame review is better: on the Bloom Tapple reel it caught the 0.5x lens, the player filming, the viral-sound joke and the jump cuts, all of which TwelveLabs missed.
1. `npm run wvr -- review -r <runId> --only <videoId>`: frames every 0.5 s on contact sheets (timestamps, cuts in red) plus a word-timed transcript from local Whisper (`mlx_whisper`, free).
2. Read every sheet and the transcript in `videos/<id>/review/`. Write the breakdown in the shared schema (`BreakdownSchema`, see `src/analyzers/schema.ts`): who holds the phone, lens, camera height, where people look, how big the acting really is, every line with its speaker, what the joke is, and where the product sits.
3. `npm run wvr -- import-breakdown -r <runId> --only <videoId> --file <breakdown.json>` validates and stores it. Then run `recreate` and `render` as usual.


```bash
npm run wvr -- all -r <runId> --from download
```

Run it in the background: three 30-second videos take about 20 minutes, and most of that is Wan rendering shots on Higgsfield. The run writes everything to `runs/<runId>/`.

## 6. Review before showing anyone

For each video in `runs/<runId>/videos/<id>/`:

1. **Look at it.** Make a contact sheet and view it:
   ```bash
   ffmpeg -loglevel error -y -i runs/<runId>/videos/<id>/final.mp4 -vf "fps=1/4,scale=180:-1,tile=5x2" -frames:v 1 /tmp/sheet.jpg
   ```
2. **Text overlays** should be short literal text ("PUBLIC BEEF"), never directions. The stitcher skips caption directions and anything over 120 characters, but check anyway.
3. **Long shots** (over ~15 s) can show the reference images as a strip of faces along the bottom. If it happens, split that shot in `shotlist.json` into shorter ones.
4. **Script** (`script.md`): same structure as the original, new words, only allowed claims, the CTA present.
5. **People** look the same from shot to shot, don't resemble the original creators, and don't look AI: no lineup facing the lens, no frozen grins, no slow floaty camera. If they do, check the shot prompts (`render/<mode>/manifest.json`) for emotion words or "smooth/slow" camera words and edit `shotlist.json`.

## 7. Iterate

- **Text-only fixes are free.** Edit `onScreenText` in `shotlist.json`, then `npm run wvr -- render -r <runId> --only <id>`. Unchanged shots reuse their paid clips.
- **Prompt or duration changes cost money.** Each changed shot is generated again. Say the cost first.
- **Switching models:** `npm run wvr -- render -r <runId> --model seedance-2.5`. It reuses the storyboard (no new stills), renders into its own folder and keeps the other model's version. Quote the cost first.
- **Product missing or a face drifting in a single take:** single takes start from `render/opening-frame.png` (set + first people + the real product). Anything in that frame stays; people who enter later come from text only, so put every player in the first shot when faces must match.
- **Bad keyframe:** look at `render/keyframes/shot-NN.png`. If the composition, a face or the product is wrong, fix `firstFrame` in `shotlist.json` and render again; only that keyframe and its shot are regenerated.
- **One video at a time:** add `--only <videoId>` to analyze, recreate or render.

## Tracking accounts over time

Each real render is recorded in `state/recreated.json` per product, and later runs skip those videos. To check a set of tracked accounts on a schedule, list their configs in a watchlist (see `config/watchlist.example.json`) and run:

```bash
npm run wvr -- watch -w config/<watchlist>.json
```

- Each config gets a fresh run. One total cap (`maxUsdTotal`) covers all of them, and configs are skipped once it's used up.
- A quiet week, with nothing new above `minOutlier`, costs only the scrape (about $0.20 per config).
- The report is written to `state/watch/<stamp>.md`. Read it, review any new `final.mp4` files (step 6), and report back as below.
- To recreate a video again on purpose, for example after changing the product, delete its entry from `state/recreated.json` or set `ranking.skipRecreated: false`.

## Costs (API prices, October 2026)

| Step | Cost |
|---|---|
| Scrape (Apify) | ~$0.12 per TikTok account, ~$0.07 per Instagram account (30 videos each) |
| Breakdown (TwelveLabs) | ~$0.05 per video |
| Script (Claude Opus 5.5 via OpenRouter) | ~$0.15 per video |
| Shots on Sume | Wan 3.0: $0.05/s at 480p, $0.10/s at 720p, $0.20/s at 1080p, 2 s minimum. Seedance 2.5: $0.10 / $0.23 / $0.57 per second, 4 s minimum |
| Storyboard | set still + one keyframe per shot, $0.034 each (Nano Banana 2.1) |
| Cast stills | ~$0.03–0.04 per person on Sume, reused across renders |

A 33-second video at 720p costs about $3.70 all-in with Wan and about $8.30 with Seedance. Every run writes `costs.json`, and `summary.md` shows the totals.

## Report back

Keep it short:

1. **What's winning:** the top videos, their numbers, and the format in one line each.
2. **Why it works:** the hook and the reusable pattern, from `breakdown.md`.
3. **The recreation:** the path to each `final.mp4`, plus anything you noticed in review.
4. **Spend:** per service and the total, against the caps.
5. **Next step:** usually "review the video", or try the other model on the same storyboard.

## When something goes wrong

| Symptom | Cause and fix |
|---|---|
| Sume 401 / 402 | `SUME_API_KEY` missing or wrong / balance too low. Top up in the Sume dashboard |
| Higgsfield 401 | `HF_API_KEY` is missing the `:<secret>` part |
| Ranking selects nothing, or only ancient videos | Wrong handle. Verify it (step 2) and scrape again |
| A stage used the wrong product or `topN` | An old run whose config was overwritten. Re-run the stage with `-c config/<name>.json` |
| Shots marked `skipped-budget` | A cap is too low for the video length. Ask before raising it |
| Download 403/401 | Instagram video URLs expire within hours or days. Scrape again and run straight through |
| Re-render charged again for unchanged shots | Something in the request changed (prompt, duration, resolution, references). Compare `render/<mode>/manifest.json` |
