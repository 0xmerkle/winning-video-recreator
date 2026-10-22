---
name: winning-video-recreator
description: Find the short-form videos that are outperforming on a brand's or creator's TikTok and Instagram Reels, break down why they work, and recreate the format for a product with new AI presenters (Apify scrape, TwelveLabs analysis, Claude script, Wan 3.0 render via Higgsfield). Use when someone wants to know what's working on organic social for a product like theirs, analyze a winning TikTok or Reel, remake a viral format for their product, or re-render or tweak an earlier run. Also use when they hand over a TikTok Shop store, a brand handle, or a product listing and ask for videos like the ones that are winning.
---

# Winning video recreator

Input: a few accounts that keep winning with a format, plus the product to promote.
Output per top video: a breakdown of why it works, a new script and shot list, and a rendered 9:16 draft with new AI presenters.

```
Apify scrape → rank outliers → download → TwelveLabs breakdown → Claude script → Wan 3.0 shots → stitched final.mp4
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

All four should say `set`: `APIFY_TOKEN`, `OPENROUTER_API_KEY` (Claude via OpenRouter), `TWELVELABS_API_KEY`, `HF_API_KEY` (`<key id>:<key secret>` joined by a colon; the key id alone returns 401).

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
| `render` | `{ "mode": "draft", "model": "wan-3.0" }` |
| `budget.maxUsdPerVideo` | about video length × $0.05 + $0.25 for a draft (a 33 s video ≈ $1.90) |
| `budget.maxUsdPerRun` | `maxUsdPerVideo` × `topN` |

```bash
npm run wvr -- validate -c config/<name>.json
npm run wvr -- scrape -c config/<name>.json      # starts a new run, ~1 min, ~$0.20
npm run wvr -- rank                               # reuses the run's config
```

Read the ranking before going further. Check the accounts returned recent videos (step 2), then tell the user what got selected and why, with numbers: views, and the outlier score (views ÷ the account's median). For example: "#1 did 1.6M views, 23x what @bloomsupps usually gets."

## 5. Analyze, write and render the drafts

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
5. **Presenters** look the same from shot to shot and don't resemble the original creators.

## 7. Iterate

- **Text-only fixes are free.** Edit `onScreenText` in `shotlist.json`, then `npm run wvr -- render -r <runId> --only <id>`. Unchanged shots reuse their paid clips.
- **Prompt or duration changes cost money.** Each changed shot is generated again. Say the cost first.
- **Final quality only when asked.** `--mode final` generates every shot again at 1080p (it doesn't upscale), so the takes will differ from the draft. Quote the estimate and get approval if it needs a higher cap.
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
| Shots (Wan 3.0 via Higgsfield) | $0.05/s at 480p, $0.10/s at 720p, $0.20/s at 1080p; 2 s minimum per shot |
| Presenter still | ~$0.10 per video, reused across renders |

A 33-second draft costs about $2 all-in, and the same video at 1080p about $7. Every run writes `costs.json`, and `summary.md` shows the totals.

## Report back

Keep it short:

1. **What's winning:** the top videos, their numbers, and the format in one line each.
2. **Why it works:** the hook and the reusable pattern, from `breakdown.md`.
3. **The recreation:** the path to each `final.mp4`, plus anything you noticed in review.
4. **Spend:** per service and the total, against the caps.
5. **Next step:** usually "review the drafts". A final render only if they want it.

## When something goes wrong

| Symptom | Cause and fix |
|---|---|
| Higgsfield 401 | `HF_API_KEY` is missing the `:<secret>` part |
| Ranking selects nothing, or only ancient videos | Wrong handle. Verify it (step 2) and scrape again |
| A stage used the wrong product or `topN` | An old run whose config was overwritten. Re-run the stage with `-c config/<name>.json` |
| Shots marked `skipped-budget` | A cap is too low for the video length. Ask before raising it |
| Download 403/401 | Instagram video URLs expire within hours or days. Scrape again and run straight through |
| Re-render charged again for unchanged shots | Something in the request changed (prompt, duration, resolution, references). Compare `render/<mode>/manifest.json` |
