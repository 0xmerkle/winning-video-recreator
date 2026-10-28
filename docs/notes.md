# Build notes

## What came from the reference project

Reference: `~/Documents/apify-work/apify-demos/recreate-ads-with-apify` (`meta-ad-competitor-analysis` Actor, `meta-ad-analysis-frontend` Next.js app). It scrapes the Meta Ad Library with `apify/facebook-ads-scraper`, ranks video creatives by public signals, analyzes the top ones with TwelveLabs (Pegasus for scene breakdowns, Marengo for search), and has Gemini write a cross-creative report.

Reused or adapted:

| Here | From | What changed |
|---|---|---|
| `src/ranking/score.ts` | `src/scoring.ts` (`scoreAd`, `rankVideoAds`) | Same idea: log-compress heavy-tailed signals, combine with weights, filter, sort, take top N. The signals are new (organic metrics instead of ad run-days and impression index), and features become per-group percentiles, so TikTok and IG aren't compared on raw counts. Weights live in config. |
| `src/lib/twelvelabs.ts`, `src/analyzers/twelvelabs.ts` | `src/twelvelabs.ts` (`analyzeVideoWithPegasus`) | Same flow: direct asset upload, poll until ready, `client.analyze` with `responseFormat: json_schema`. Moved to Pegasus 1.6, added an asset-id cache next to the file, and the schema is generated from our Zod schema (one source of truth). Marengo indexing was dropped (only needed for search). |
| `src/analyzers/schema.ts` | `videoCreativeAnalysisSchema` + `VideoCreativeAnalysis.blueprint` | Kept the hook / pacing / scenes / CTA / whyItLikelyWorks / reusablePatterns structure. Added per-shot framing, camera angle/movement, setting, text style and transitions, plus beats, audio and presenter archetype, because recreation needs more than intelligence. |
| `src/analyzers/prompt.ts` | `buildVideoAnalysisPrompt` | Kept "keep each field atomic; the hook is the literal line, the explanation goes elsewhere" (they had to clean this up afterwards with `cleaning.ts`). Added the rule to describe people generically. |
| `src/lib/json.ts` | `src/json.ts` (`extractJsonObject`, `jsonrepair`) | Trimmed. Only used for TwelveLabs output; the Claude calls use structured outputs. |
| `src/lib/env.ts` `getSecret` | `src/providers.ts` | Same. |
| `src/lib/http.ts` `downloadFile` | `src/media.ts` | Streams to disk, retries, writes atomically. |
| Run outputs | `REPORT` / `RAW_DATA` KV records | Same split of raw vs clean output, as files under `runs/<id>/`. |
| Library + thin entry point | Actor `main.ts` + frontend `lib/` | The core is a library (`src/index.ts`) so a Next.js app can import it, the way the frontend called the Actor. |

Not carried over: Gemini report synthesis (Claude covers analysis and writing here), the Apify Actor wrapper (v0 is a local CLI), the Marengo search "interrogate" agent (a good next step for the UI), and `cleaning.ts` (structured outputs make it unnecessary).

## Design decisions

- **Stages communicate only through files** in `runs/<runId>/`. Any stage can be re-run (`npm run wvr -- render --run <id> --mode draft`). The config passed on re-run wins, so you can change the render mode or product without rescraping.
- **One breakdown schema** shared by all analyzers (`BreakdownSchema`). The recreate and render stages don't care which analyzer ran.
- **Analyzer `auto`**: twelvelabs if `TWELVELABS_API_KEY` is set and the video downloaded (it hears the audio; switched 2026-10-21), then claude-frames, then stub. If a real analyzer fails in auto mode, the stage falls back to stub and logs it; an explicitly chosen analyzer fails hard.
- **Text overlays** are drawn with `@napi-rs/canvas` and composited with ffmpeg's `overlay` filter. This machine's Homebrew ffmpeg 8.1.1 has no `drawtext` or `subtitles` filter (no freetype/libass), and many installs are like that.
- **Seedance 2.5 shots are at least 4 s.** Short-form shots are often 1–3 s, so we generate at least 4 s and trim in `stitch.ts`. The budget accounts for the generated seconds, not the on-screen seconds. Kling 3.0 multi-shot (1–15 s per cut, up to 6 cuts in one request) is the obvious way to cut that waste. Since 2026-10-21 the default model is Wan 3.0, which takes 2–30 s and costs a fraction of Seedance per second.
- **Presenter consistency**: one AI presenter still (Soul, 9:16) per video, cached in `render/presenter.json`, passed as an `image_urls` reference to presenter shots. Draft and final reuse the same character.
- **Budget**: before each shot we price the request (`/estimate`, or the config table) and skip it with a placeholder card if it would exceed `maxUsdPerRun` or `maxUsdPerVideo`. Concurrent reservations count. Cost is booked when a request completes, before download. The output URL is kept so a failed download can be retried without paying again. A re-run with an identical request body reuses the existing clip.
- **Upload cache** (2026-10-21): local product images are uploaded once per run and cached in `render/uploads.json` by content hash. Before this, every render re-uploaded, got a new URL, changed every request body and paid for every shot again (cost ~$1.70 on the first Bloom run).
- **Overlay guard** (2026-10-21): `overlayText` in `stitch.ts` skips `onScreenText` that is a caption direction ("Word-by-word captions: …") or longer than 120 characters. The shot-list schema now asks for literal overlay text only.
- **Stage commands keep the run's config** (2026-10-21): without `-c`, a stage on an existing run reuses `runs/<id>/config.json` instead of `config/example.json`.
- **Recreated ledger** (2026-10-22): `state/recreated.json`, keyed by product + video id, written after a real render with at least one generated or reused shot. Rank skips entries from other runs (never its own, so re-ranking a finished run keeps its selection). It lives outside `runs/` so deleting runs doesn't cause paying twice.
- **Outlier floor** (2026-10-22): applied at selection, after ranking, because the outlier score needs the account median. With Bloom's three winners skipped and no floor, the next pick was a TikTok at 0.8x its account median.
- **Watch** (2026-10-22): `runWatchlist` in `pipeline.ts`. The total cap is enforced between configs and by clamping each run's Higgsfield cap; the non-render services are covered by a fixed reserve rather than metered live.
- **Cross-posts**: the same video posted to TikTok and IG is selected once (`selectDistinct`, caption fingerprint per handle).
- **Picked links** (2026-10-23): `config.links` and `wvr link <url...>`. A link is a judgment the user already made, so its video skips the filters, the outlier floor (its own account median makes it 1.0x anyway) and `topN`, but not the recreated ledger. Videos carry `pick: { link, note }`. Links are fetched last, so when an account scrape returns the same video, the picked copy wins the dedup. `link` builds a fresh run from the config with `accounts: []`.
- **Screen recordings** (2026-10-23): app UI is the one thing video models reliably get wrong, so `product.screenRecordings` are spliced in for shots with `screenRecording` set. The shot-list field is required (Claude strict outputs) and `''` means generated. `applyRecordings` cleans the writer's output: unknown ids fall back to generation, and screen shots are capped to the clip's usable length and made presenter-free. Render resolves recordings again, so a clip deleted between recreate and render falls back too. Screen shots are muted: voice is per-shot model audio, so a line written on a screen shot is lost. The prompt tells the writer to put it on a neighbouring shot or in the overlay. iPhone recordings (about 9:19.5) are center-cropped to 9:16 like every other clip.
- **Per-shot delivery** (2026-10-25): `presenter.voice` was added to every speaking shot, so in the first tenk draft a "calm, deadpan" payoff shot came out screaming like the hook. Shots now have a `delivery` field (required in the schema, `''` = use the default). When set, it replaces the voice in that shot's prompt and adds "In this shot the presenter is …". Writer rule 10 tells Claude to set it whenever a shot's mood differs. Shot lists without the field build the exact same prompt as before, so cached clips keep their request hash.
- **Overlay position** (2026-10-25): `render.overlayPosition` (auto | top | middle | bottom). The tenk config uses `top`, centered at 12% of the height, above where a presenter's face usually is. `auto` keeps reading the position from the breakdown's text style, which put tenk's first draft across the presenter's face.
- **Sume** (2026-10-23/25): every response is wrapped as `{data: …}`, and the client unwraps it. Missing that once cost about $0.93 of untracked jobs. Inputs must be public HTTPS URLs, since there's no upload. Retries are idempotent: a stable key per request body, plus `-a2…` after a failed attempt.
- **QA stage** (2026-10-25): `wvr qa`, documented in `.claude/skills/verify-tenk-video/`.
  - Deterministic ffmpeg checks run first, then a vision review that grades each criterion separately. Outcome: pass / fail / blocked.
  - The verdict is never softened, and a vision review is never re-rolled for a better answer.
  - **Clipped dialogue (fixed 2026-10-25), two causes:**
    - Wan rounds durations up and the stitcher trimmed back mid-word. Render now keeps a clip until its sound stops (`soundSafeSeconds`, at most +1.5s) and records the real length in the manifest. QA grades that real cut.
    - Lines longer than their shot: the model just stops talking. Recreate now lengthens speaking shots to fit their line (`fitLines`: about 2.5 words a second plus a beat, in whole seconds), plus writer rule 11.
    - Proven on tv-test01 with Whisper word timings. Before the fix, shot 3 cut "Shared the…". After, both lines are said in full: shot 2 ends at 2.8s of 3.0s, shot 3 at 5.0s of 5.04s.
    - QA's cut-off check uses a faster-whisper transcript when `WVR_WHISPER_PYTHON` is set (`scripts/transcribe.py`), falling back to loudness. That also enables `unplanned-voice`, which caught a scream ("Aaaah!") before shot 3's calm line, from that shot list's missing per-shot delivery.
  - Stage commands save the config they ran with into `runs/<id>/config.json`. A stage run with the wrong `-c` overwrites the run's config, which happened once with `qa`. `qa` now defaults to the run's own config.
- **Organic only**: v0 sources are profile videos. Posts the platform marks as boosted (TikTok `isAd`, IG `paidPartnership`) are flagged in the table and can be dropped with `scrape.skipPaid`.

## Live test data

Three small live runs on 2026-10-08 (well under the cap): `clockworks/tiktok-scraper` on `@duolingo` (10 videos, video download + subtitles), `apify/instagram-reel-scraper` on `duolingo` (8 reels), `apify/instagram-profile-scraper` on `duolingo` (follower count). The normalized output is in `fixtures/duolingo.videos.json` (17 videos). The raw dumps were not committed. The `videoUrl`s in fixtures point at the Apify KV store (kept 7+ days) and signed IG CDN URLs (expire). When they expire, the download stage logs a warning, the stub analyzer falls back to metadata-only, and the pipeline still finishes.
