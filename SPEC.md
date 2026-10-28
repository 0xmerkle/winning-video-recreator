# winning-video-recreator: spec (v0, 2026-10-08)

Video idea: find short-form videos that are already working on organic social for products like yours, understand why they work, and recreate the format for your own product with Higgsfield. This is about organic content, so don't call these "ads" in naming or copy.

## The scenario
A TikTok Shop affiliate or app marketer finds accounts that keep winning with a format while promoting a product, either the same product or one similar to theirs.
1. Scrape those accounts' videos.
2. Rank what's performing.
3. Download and understand the top videos.
4. Recreate them closely with Higgsfield for your own product.
5. Post on your own account. Posting is manual and out of scope.

Demo niches: mobile apps and e-commerce / TikTok Shop products.

## Decisions
- TypeScript. Harness level for v0: CLI plus a config file, drivable from Claude Code. A Next.js + shadcn/ui front end is optional and comes later.
- Sources in v0: **TikTok and Instagram Reels**, organic only. Meta Ad Library and TikTok Creative Center come later.
- Discovery: **a list of accounts we pick ourselves**, set in config. Hashtag and niche discovery comes later.
- Fully automatic after sourcing. Once accounts and the product are set, it runs end to end with no approval steps.
- Outputs per selected video:
  - a breakdown of why it works
  - the recreated script and shot list
  - a rendered video via Higgsfield
- Update 2026-10-21: generate with **Wan 3.0** via the Higgsfield API (default model), and ingest with **TwelveLabs** first (analyzer `auto` prefers it). Format-only recreation still applies: no source video goes into Wan. Demo niches stay apps and TikTok Shop products.
- Keys: the user has Apify and TwelveLabs keys; Higgsfield is pending. Higgsfield rendering needs a mock / dry-run mode until the key exists.

## Ranking ("winning")
Organic metrics per video:
- views, likes, comments, shares
- like:comment ratio, share:comment ratio
- engagement rate
- outlier score: views versus the account's own median

Weights are configurable. Reuse heuristics from `~/Documents/apify-work/apify-demos/recreate-ads-with-apify` where they apply.

## Analysis (pluggable)
A module of analyzers that share one output schema:
- **claude-frames:** ffmpeg extracts frames (scene changes and a fixed interval). Claude analyzes frames together with the transcript (from the scraper's subtitles when available).
- **twelvelabs:** a script or tool that Claude can call to run TwelveLabs analysis properly.

Output schema:
- hook (first 1–3 s)
- beats with timestamps
- per-shot visuals: framing, camera, setting, subject, on-screen text, transitions
- pacing
- audio/voice style
- CTA
- why it works

## Recreation
- Recreate closely: same hook pattern, beat order, pacing, shot composition, on-screen text style and visual look, with your product swapped in.
- The script is adapted for your product in your own words (close in structure and tone, not copied word-for-word).
- Presenters are new AI characters, never a likeness of the original creator.
- Original footage and audio are not reused in the output.
- Render pipeline:
  1. Storyboard each shot (a composed first frame from the set, the cast and the real product photo), then animate it with the chosen video model on Sume (Wan 3.0 or Seedance 2.5, switchable). One render, no draft-then-final phase (decided 2026-10-28).
  2. Stitch with ffmpeg.
  3. Add on-screen text.
- Generated videos should carry platform AI-content labels when posted.

## Secrets
Stored in `.env.local`, which is gitignored. Tooling never reads or prints `.env*` contents outside the app's own config loading.
