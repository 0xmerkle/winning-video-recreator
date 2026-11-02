# Session recap (2026-10-21 to 2026-11-02)

Read this first when resuming. Code is on branch `continue-working` (pushed through `0fa3b17`; `e7b6a5a` and `45a5e23` are committed but not yet pushed).

## What the system does

`npm run wvr -- all -c config/<name>.json`: Apify scrapes tracked TikTok/Instagram accounts → rank by outlier score (views ÷ account median, floor `ranking.minOutlier`) → download → analyze (TwelveLabs, or frame by frame in Claude Code) → Claude (via OpenRouter) writes a new script + shot list for the product → render on Sume → `final.mp4` with text overlays.

`npm run wvr -- copy <url> [url...] -c config/<name>.json`: copy mode. Scrapes just those posts and recreates them (no floor, no ledger).

## Decisions made (don't relitigate)

- **Render provider: Sume** (0% markup API). Higgsfield stays as an option. Keys: `APIFY_TOKEN`, `TWELVELABS_API_KEY`, `OPENROUTER_API_KEY`, `SUME_API_KEY` (`HF_API_KEY` = `id:secret` only for Higgsfield).
- **Model: Seedance 2.5 at 720p** for Bloom (judged less AI-looking than Wan 3.0, costs about 2.3x). Switch with `--model`.
- **No draft-then-final phase.** `render.mode` is `mock` (free preview of prompts and cost) or `live`.
- **Single take is the default** (`render.strategy: single`): the whole video as one generation, prompted as a timed script, starting from a composed **opening frame** (set still + every player + the real product photo). Per-shot storyboard mode (`shots`) exists for fast-cut formats; it looked stitched and the voices changed per cut.
- **One video per run** (`topN: 1`) for Bloom, caps $7.50 per run and per video.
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

## Open items

1. Voices: not yet confirmed to sound human; next step if not is one TTS voice per character + lip-sync (Sume has Sync Lipsync 3).
2. Remaining AI tells: props morphing mid-take, card logic (all X's), occasional cast drift on Seedance.
3. `.env.example` still needs `SUME_API_KEY=` and `OPENROUTER_API_KEY=` added by hand.
4. Automation not built: weekly `watch` → drafts to Slack → Post Bridge upload as TikTok drafts with `is_aigc` (it can't add TikTok Shop product tags; that stays manual). Research: affiliate ban wave for "unoriginal/repetitive" content; tagged videos get less organic reach.
5. Video about this workflow: cost-argument section drafted in chat (two versions; house rules ban dollar amounts on camera, so Version A uses ratios). Angle: Apify data was 1% of spend and decided where the other 99% went.
