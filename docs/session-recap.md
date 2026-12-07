# Session recap (2026-10-21 to 2026-11-05)

Read this first when resuming. This folder is not a git repository right now (checked 2026-11-05); the earlier note said the code was on branch `continue-working`.

## What the system does (since 2026-11-05)

1. `npm run wvr -- find --product <TikTok Shop link>`: TikTok Shop videos selling that product, by revenue (lergassy/tiktok-shop-videos-scraper, ~$0.07), with a copy line per video. Also `--shop`, `--keyword`, `--creator`, `--category`.
2. `npm run wvr -- copy <TikTok URL> --product <TikTok Shop link> --mode mock`: builds the product config from the listing (once), then scrape → download → TwelveLabs breakdown → Claude script → free mock render.
3. `npm run wvr -- render --mode live`: stills + opening frame + one continuous take on Sume (Seedance 2.5 by default) → `final.mp4` with text overlays.

The Claude Code skill is `.claude/skills/winning-video-recreator/SKILL.md` (project-scoped: it only loads when Claude Code starts in this folder).

## Decisions made (don't relitigate)

- **Render provider: Sume** (0% markup API), the only one since 2026-11-05. Keys: `APIFY_TOKEN`, `TWELVELABS_API_KEY`, `OPENROUTER_API_KEY`, `SUME_API_KEY`.
- **Model: Seedance 2.5 at 720p** for Bloom (judged less AI-looking than Wan 3.0, costs about 2.3x). Switch with `--model`.
- **No draft-then-final phase.** `render.mode` is `mock` (free preview of prompts and cost) or `live`.
- **Single take only**: the whole video as one generation, prompted as a timed script, starting from a composed **opening frame** (set still + every player + the real product photo). The per-shot mode looked stitched and the voices changed per cut; it was removed 2026-11-05.
- **Two analysis paths:** TwelveLabs for unattended runs; frame by frame in Claude Code (`wvr review` → write breakdown → `wvr import-breakdown`) when someone is in the session. The frame-by-frame path clearly beat TwelveLabs on Bloom's Tapple reel.
- **Organic/affiliate content, not ads.** No posting from the pipeline.

## Bloom results

Tracked: TikTok `@bloom`, Instagram `@bloomsupps` (not `@bloomnutrition` / IG `@bloom`). Product: Bloom Sparkling Energy (packshot `assets/bloom/sparkling-energy.jpg`).

Rendered: Tapple vocal stims (several iterations), Silent Library "film me for my mom" and "wax strip" (Wan and Seedance versions in `runs/20261028-204426-bloom-tiktok-shop/videos/*/render/`). Total Bloom spend $44.55 (Apify $0.43, analysis + scripts $2.21, video $41.91). A finished 30 s video now costs about $7.60 on Seedance, $3.30 on Wan.

## Lessons baked into the code

- Posed group reference stills make every shot a grinning lineup → one candid neutral still per person, with woman/man in the prompt, cached by prompt.
- Emotion words and "smooth/slow/cinematic" camera words make it look AI → writer rules ban them; camera copied from the original.
- Products only appear reliably when they're in the opening frame. Sume refuses `image_url` together with reference images (Wan and Seedance).
- Uploads cached per run (re-uploads changed request bodies and caused paid re-renders). Wan's real API price is $0.05/$0.10/$0.20 per second.

## Copy-mode test (2026-11-02)

`runs/20261102-164902-bloom-tiktok-shop-copy`: the top three Bloom finds (@babypinkcashmere boo basket, @ka.devore 12-pack pitch, @desireebaca_ checkout skit), mock render, $0.57. Live Seedance would be $1.74 / $4.28 / $4.59. The mock showed the single-take prompt was hardcoded for game night (product "on the table near the players… drinks from it once", sound "the game clicking", "says to the others"); `buildTakePrompt` and the opening frame now take placement, speech and sound from the shot list. Writer rule 14 now marks splits inside one original shot "continuous" so single-take originals don't get jump cuts. These prompt changes alter request bodies, so re-rendering older runs (Tapple, Silent Library) will generate again rather than reuse cached clips.

## Realism pass (2026-11-02)

The boo basket rendered on Wan 3.0 ($0.70) after Seedance failed twice on Sume's rate limit. Cans held up; Wan said the line once instead of twice and left 3.5s silent, added a second pumpkin, and briefly blew one can up to giant size. Checked against an AI UGC realism playbook (X threads, Aug-Nov 2026), the take prompt now: spells out `product.labelText` in the take and opening-frame prompts (Bloom's leaves out the "boosts metabolism / supports mood" line on purpose), asks for every line exactly as written including repeats, locks objects (nothing appears, vanishes or multiplies; product at real size), and describes the camera as never stabilized (wobble, autofocus hunts, rolling shutter). The playbook's other points: Seedance 2.5 is the consensus model, and models should be judged on 3-5 takes, not one. Another prompt change, so older runs re-render rather than reuse clips. The shots strategy (`MOTION_REALISM`) didn't get these.

## Remakes promote the original video's product (2026-11-02)

Copy mode used to recreate any video for whichever config was passed, and Bloom was the only real one; the user pointed out the point is to remake a video for the product it sells. `wvr copy <url> --product <link>` and `wvr product <link>` now build `config/products/<name>.json` from the TikTok Shop listing (`src/shop-product.ts`: trakk/tiktok-shop-search-scraper product_details, Claude brief from listing + photos, packshot into `assets/products/`). `copy` without `-c` or `--product` now errors instead of falling back to config/example.json. TikTok doesn't expose the linked product: clockworks has only `hasTikTokShopProduct` and the page data has no anchor. First case: @nerdynuts 7622072947846450463 sold a seasonal "Cadbun…" Easter flavor that is no longer listed, so the user picked Avalanche (79.5K sold). Mock run `runs/20261102-211240-nerdy-nuts-avalanche-peanut-butter-treat`, $0.15; live Seedance would be about $2.43.

Avalanche went live on Seedance ($2.44, run total $2.59): the jar and label matched the listing, but a window appeared mid-take because the take prompt's Look line always asked for "a blown-out window" (now "only if the room has one"). The 🥺 overlay emoji rendered as a box (emoji fonts added to the overlay font stack), and `overlayLook` read "no background box" as a box and "all lowercase" as lower third (both fixed). The clip was re-stitched with the fixed overlay at no cost; the window fix needs a new live take.

## Trimmed to the copy flow (2026-11-05)

The user wants the project to be one flow they can explain on camera: find TikTok Shop videos that sell → copy one for the product it sells → mock → live. Removed: account scraping, outlier ranking, `all`/`watch`, the watchlist and the recreated ledger (`src/stages/rank.ts`, `src/ranking/`, `src/state.ts`), Instagram (`src/sources/instagram.ts`), Higgsfield (`src/render/higgsfield.ts`) and shot-by-shot/storyboard rendering. The scrape stage now selects every given video (`scrape/selected.json`; old runs' `rank/selected.json` still opens). `find` runs without a config and prints one copy line per video with `--product`. Render defaults to Seedance 2.5, `render.openingFrame` replaces `storyboard`. Kept: `review` / `import-breakdown`. The pre-trim code is in `archive/before-trim-2026-11-05.tar.gz`. The Avalanche take request rebuilds byte-identical, so old renders stay cached. 27 tests (the removed features' tests went with them).

Nerdy Nuts re-run with the trimmed flow (2026-11-05, `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat`, mock $0.16): the product config was reused. Two fixes from it: a video with no spoken lines got "one person talking" in its sound line (now "Nobody speaks"), and the skill's dollar amounts were mangled when the skill was given arguments, because `$0`, `$1`… are argument placeholders in skill text (prices in SKILL.md are now written as "0.07 USD"). Claude Code also loads skills at session start, so a session started before a SKILL.md edit keeps the old text.

Live result (2.59 USD for the run): the closest Avalanche take yet, a stretchy dripping scoop and no speech, but the side of a woman's face showed for the first 2 s. Cause: one full-person reference photo per cast member, and the opening-frame prompt said to keep her face. Fix: cast members have `handsOnly` (the writer sets it when the original shows only hands); then the reference photo is hands only, and the opening frame and take say no face. Tested live the same day (2.41 USD more, run total 4.99 USD): hands-only reference photo, opening frame and take, no face anywhere, stretchy scoop, no speech. The neon squiggle drifted into cursive letters ("ere") mid-take. The first take, with the face, is kept in render/first-take-with-face/.

## Open items

1. Voices: not yet confirmed to sound human; next step if not is one TTS voice per character + lip-sync (Sume has Sync Lipsync 3).
2. Remaining AI tells: props morphing mid-take, card logic (all X's), occasional cast drift on Seedance.
3. `.env.example` still needs `SUME_API_KEY=` and `OPENROUTER_API_KEY=` added by hand.
4. Out of scope by choice (2026-11-05): scheduled watching, posting automation. Research kept for later: affiliate ban wave for "unoriginal/repetitive" content; tagged videos get less organic reach.
5. Video about this workflow: cost-argument section drafted in chat (two versions; house rules ban dollar amounts on camera, so Version A uses ratios). Angle: Apify data was 1% of spend and decided where the other 99% went.
