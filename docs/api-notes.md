# API notes (researched 2026-10-08)

> Since 2026-11-05 the project is the copy flow only (find → copy → mock → live, TikTok, Sume). Sections about account scraping, outlier ranking, Instagram, Higgsfield and shot-by-shot rendering describe removed code; the old code is in `archive/before-trim-2026-11-05.tar.gz`.

What each external API gives us, the fields the pipeline depends on, and the limits that shaped the design.

## Apify: TikTok (`clockworks/tiktok-scraper`)

Source: Actor input/output schema via Apify MCP `fetch-actor-details`, https://apify.com/clockworks/tiktok-scraper. Verified with a live 10-video run on `@duolingo`.

**Input we send** (`src/sources/tiktok.ts`):
- `profiles: [handle]`, `resultsPerPage` (videos per profile), `profileScrapeSections: ["videos"]`, `profileSorting: latest | popular | oldest` (popular is capped by TikTok at ~400–500 videos), `excludePinnedPosts`.
- `shouldDownloadVideos: true` (paid add-on, about $0.001/video). The MP4 is stored in the run's key-value store and its URL is in `mediaUrls[0]`, e.g. `https://api.apify.com/v2/key-value-stores/<id>/records/video-<handle>-<date>-<id>.mp4`. Without this, `videoMeta.downloadAddr` points at TikTok's CDN, which usually rejects requests without TikTok cookies/headers.
- `downloadSubtitlesOptions`: `NEVER_DOWNLOAD_SUBTITLES` | `DOWNLOAD_SUBTITLES` (free when TikTok has them) | `DOWNLOAD_AND_TRANSCRIBE_VIDEOS_WITHOUT_SUBTITLES` | `TRANSCRIBE_ALL_VIDEOS` (transcription about $0.04 per started minute).
- Optional `oldestPostDateUnified` (date or "N days"; paid filter).
- Also available, not used yet: `aiVideoDescription` / `aiVideoSummary` (per-second AI description, could replace part of our analysis), `commentsPerPost`, hashtag and search inputs (`hashtags`, `searchQueries`) for later discovery.

**Output fields we use**: `id`, `text`, `createTimeISO`, `webVideoUrl`, `playCount` (views), `diggCount` (likes), `commentCount`, `shareCount`, `collectCount` (saves), `isPinned`, `isAd`, `isSponsored`, `isSlideshow`, `hasTikTokShopProduct`, `authorMeta.name`, `authorMeta.fans` (followers), `musicMeta.*`, `videoMeta.duration|width|height|coverUrl|downloadAddr`, `videoMeta.subtitleLinks[] { language, downloadLink }` (WebVTT stored in the KV store), `videoMeta.transcriptionLink`, `mediaUrls[]`.

Observed: `isAd: true` shows up on ordinary-looking brand posts that were boosted. We keep them by default and flag them (`scrape.skipPaid` drops them). Slideshows (`isSlideshow`) are skipped.

Pricing (pay per event, BRONZE tier): $0.003 per result, +$0.001 video download, +$0.041 per transcribed minute, $0.001 per run start.

**Search vs. the shop flag** (tested 2026-11-02): `searchQueries` + `searchSection: "/video"` and `hashtags` work, but they surface viral clips, not shop videos. "energy drink" / "sugar free energy drink" / #energydrink: 0 of 90 had `hasTikTokShopProduct`. Re-scraping 20 of them by `postURLs` also came back false, while a known shop-tagged Bloom post came back true, so the flag is reliable and those videos really aren't tagged. Shopping-intent searches ("tiktok shop energy drink", #tiktokmademebuyit) gave 5 of 90, four of them `isAd`. For shop videos, use the Actor below.

## Apify: TikTok Shop videos (`lergassy/tiktok-shop-videos-scraper`)

Source: input/output schema via Apify MCP `fetch-actor-details`; verified live 2026-11-02 on the keyword "energy drink" and Bloom's product link (51 rows). Community Actor (about 130 users), used only by `wvr find`.

**Input** (`src/find.ts`): any of `keywords`, `productIds` (TikTok Shop product links or IDs: the videos selling that product), `shopIds`, `creators`, `categories`; with none, the country's overall top list. `country` (US default, 15 markets), `period` last30Day | last7Day | lastDay (or `month: "2026-09"`), `sortBy` revenue | views | revenueGrowth | adsRoas, `maxResultsPerSource` (minimum 25), `minRevenue`/`maxRevenue`, `minFollowers`/`maxFollowers`, `aiVideos` all | only | exclude, `addAnalytics` (paid, $0.04/row: units sold, GPM, CPA, duration).

**Output fields we use**: `videoId`, `url`, `title` (the caption), `creatorUsername`, `publishedAt`, `revenue` (USD, for the period), `views`, `isAd` (also run as a Spark Ad; most selling affiliate videos are), `isAiVideo`, `sourceInput`. The last row is `type: "notice"` with the run's charge summary; per-input failures come back as rows with `error`. No duration without analytics. `videoId` matches the TikTok id, so `tiktok:<videoId>` lines up with `state/recreated.json`.

Pricing (BRONZE): $0.0027 per video, $0.005 per run start; duplicates across inputs aren't charged. The run's `usageTotalUsd` doesn't include these events, so `find` estimates the cost from the row count.

## Apify: Instagram Reels (`apify/instagram-reel-scraper`)

Source: https://apify.com/apify/instagram-reel-scraper (schema via MCP). Verified with a live run on `duolingo` (8 reels).

**Input**: `username: [handle or URL]`, `resultsLimit`, `onlyPostsNewerThan`, `skipPinnedPosts`, `includeSharesCount` (paid, $0.006/reel), `includeTranscript` (paid, per minute), `includeDownloadedVideo` (paid per MB; we skip it and download `videoUrl` directly).

**Output fields we use**: `id`, `shortCode`, `type` ("Video"), `caption`, `url`, `timestamp`, `ownerUsername`, `videoPlayCount` (views; `videoViewCount` is usually null), `likesCount` (can be -1 when hidden), `commentsCount`, `sharesCount` (only with the add-on), `videoDuration`, `dimensionsWidth/Height`, `videoUrl` (signed Instagram CDN URL, expires within hours or days, so download soon after scraping), `displayUrl`, `hashtags`, `isPinned`, `paidPartnership`, `musicInfo.*`.

**No follower count** in reel output. We look it up with `apify/instagram-profile-scraper` (`{ usernames: [...] }` → `followersCount`), one cheap run per scrape (verified live: duolingo = 5,329,123). The transcript field name for the add-on isn't in the inferred schema, so the normalizer accepts `transcript` or `transcription`.

Pricing: $0.0023 per reel (BRONZE), shares +$0.006, transcript +$0.041/min, download +$0.015/MB.

## Higgsfield API

Sources: https://higgsfield.ai/higgsfield-api, https://docs.higgsfield.ai/docs/llms.txt, `/docs/concepts/requests.md`, `/docs/concepts/errors.md`, `/docs/concepts/rate-limits.md`, `/docs/concepts/file-uploads.md`, `/docs/concepts/billing-and-retention.md`, `/docs/models/video-generation.md`, `/docs/models/seedance-2-5/*.md`, `/docs/models/kling-3/standard-text-to-video.md`, `/docs/models/genjutsu/motion-transfer.md`, `/docs/models/kling-3-motion-control/std.md`, `/docs/openapi.json`, and (2026-10-21) `/docs/models/wan-3/{text-to-video,reference-to-video}.md`.

- **Base URL** `https://api.higgsfield.ai`. **Auth** `Authorization: Key ${HF_API_KEY}`. We keep one `HF_API_KEY` value (switched 2026-10-21); it must hold `<key id>:<key secret>`. Verified 2026-10-21: the 36-char key id alone returns 401 with `Key`, `Bearer` and the legacy `hf-api-key` header. Keys come from https://console.higgsfield.ai (model availability is per account).
- **Submit** `POST /<model path>` with a JSON body and an `Idempotency-Key` header. Response: `{ status: "queued", request_id, status_url, cancel_url }`. Use the returned URLs; don't build them yourself.
- **Poll** `GET /requests/{id}/status`. Statuses: `queued`, `in_progress`, `completed`, `failed`, `nsfw`, `canceled`. Completed video: `video.url`; image: `images[0].url`. Webhooks are available via an `hf_webhook` query param.
- **Cancel** `POST /requests/{id}/cancel`: 202 while queued, 400 once processing started. Canceled, failed and nsfw requests are not charged.
- **Estimate** `POST /estimate/<model path>` with the same body → `{ credits, usd }`. The render stage calls this before each shot and falls back to a per-second price table in config.
- **Uploads** `POST /files/generate-upload-url { content_type }` → `{ public_url, upload_url, upload_headers }`, then `PUT` the file to `upload_url` (without Higgsfield credentials). Use `public_url` as `image_url`/`image_urls`/`video_url`. Images: jpeg/png/webp/gif; video: mp4; audio: wav.
- **Errors**: 400 (bad params *or* the concurrency limit, e.g. "Maximum number of concurrent requests (4) has been reached"), 401, 403 (no credits), 404, 422 (validation, or an idempotency key reused with different params), 423 (model temporarily blocked), 500, 503. Retry 5xx and network errors with backoff and jitter, and resend submissions with the same idempotency key.
- **Rate limits**: per account and model, mainly concurrency (queued + processing). No rate-limit headers. We cap concurrency with `render.concurrency` (default 2).
- **Retention**: outputs stay available for at least 7 days. We download immediately and keep the output URL in the manifest.
- **Pricing**: pay per generation, per second for video. Marketing page sale prices per second: Seedance 2.5 $0.144, Seedance 2.0 $0.0985, Kling 3.0 $0.042, Wan 3.0 $0.025 (marketing page only; the API bills $0.05/s at 480p, $0.10/s at 720p, $0.20/s at 1080p, per `/estimate` on 2026-10-21), MiniMax Hailuo 2.3 $0.0117, Cinema Studio 4.0 $0.2057, Genjutsu $0.159. Resolution changes cost: Higgsfield's own Seedance 2.5 pricing post says 480p drafts cost about 24 credits vs 52 at 720p for the same clip.

### Models relevant to 9:16 short-form

| Model (path) | Inputs | Duration | Aspect ratios | Audio | Notes |
|---|---|---|---|---|---|
| **Wan 3.0** `alibaba/wan-3.0/text-to-video` (default) | prompt | **2–30 s** | 16:9, 4:3, 1:1, 3:4, **9:16**, adaptive (default) | `generate_audio` (default true) | `resolution` 480p/720p/1080p (default 1080p), `seed` (only nonzero is forwarded), `enable_thinking` |
| Wan 3.0 `alibaba/wan-3.0/reference-to-video` | `image_urls` (≤10), `video_urls` (≤5, 30 s total), `audio_urls` (≤5 WAV/MP3, 30 s total), `file_url` or `link_url` (forces thinking), prompt | 2–30 s | as above | yes | we send only our own images (presenter still + product), never `video_urls` |
| Seedance 2.5 `bytedance/seedance-2.5/text-to-video` | prompt | 4–30 s | 16:9, 4:3, 1:1, 3:4, **9:16**, 21:9 | `generate_audio` (default **true**) | `resolution` 480p/720p/1080p, `bitrate_mode`, `output_format` mp4/mov |
| Seedance 2.5 `.../image-to-video` | `image_url` (+ optional `end_image_url`), prompt | 4–30 s | follows the image | yes | framing follows the input image |
| Seedance 2.5 `.../reference-to-video` | `image_urls` (≤30), `video_urls` (≤10), `audio_urls` (≤10), prompt | 4–30 s | 9:16 supported | yes | ≤50 refs total; video/audio refs normalized to ≤30 s each type |
| Seedance 2.5 `.../video-edit`, `.../video-extend` | source `video_url` + refs | from source | follows source | yes | region edits / extend |
| Kling 3.0 std `kling-video/v3.0/std/text-to-video` | prompt, optional `multi_shots` + `multi_prompt` (1–6 shots, 1–15 s each) | 3–15 s | 16:9, **9:16**, 1:1 | `sound` on/off | multi-shot generates several cuts in one request |
| Kling 2.5 Turbo, Hailuo 2.3 (in openapi.json) | prompt (+ `image_url`) | 5/10 s, 6/10 s | no aspect param on t2v | no | cheap, but no 9:16 control on text-to-video |
| Soul `higgsfield-ai/soul/standard` (image) | prompt | — | includes 9:16 | — | used for the presenter reference still |

**Draft mode**: The Seedance 2.5 docs have no "draft" parameter. The cheap draft lever is `resolution: "480p"`. Our `render.mode=draft` uses 480p (`render.draftResolution`). `final` uses `render.finalResolution` (1080p by default). A third-party settings guide says live Seedance 2.5 may be limited to 480p/720p even though the schema lists 1080p. If 1080p is rejected, set `finalResolution: "720p"`.

Wan 3.0 Prime (`alibaba/wan-3.0-prime/{text,image,reference}-to-video`) also exists; not wired, and its price wasn't checked. Wan 3.0 is not in `openapi.json`, which the docs say is not the authoritative catalog. Model availability is per account.

**Reference-video recreation exists, but we don't use it on creator videos by default:**
- Seedance 2.5 and Wan 3.0 `reference-to-video` accept `video_urls`, and Seedance `video-edit` restyles a source video.
- Genjutsu `higgsfield/genjutsu/motion-transfer/v1.0` "transfers motion from a reference video to characters, products, or clothes" (`video_url` + 1–8 `image_urls`, output length follows the source, max 30 s).
- Kling 3.0 / 2.6 Motion Control (`kling-video/v3/motion-control/std|pro`) applies motion from a 3–30 s source video to a character image. `keep_original_sound` defaults to **"yes"**.

All of these would feed the original creator's footage (and with Kling, possibly their audio) into the output. That breaks the recreation rules (no reuse of original footage/audio, never the creator's likeness), so v0 recreates from text prompts plus our own references only (product images and a generated presenter still). `assertAllowedReference` in `src/stages/render.ts` rejects TikTok/Instagram/Apify-hosted media and anything under `runs/`. See the open question in the README.

**Voiceover**: Seedance 2.x and Kling 3.0 generate native audio. We put the line in the prompt as dialogue (`The presenter says to camera, <voice>: "..."`), so each clip comes back with speech and lip movement. There's no Higgsfield TTS endpoint in the catalog. Separate TTS (e.g. ElevenLabs) would need a `VoiceoverProvider` seam plus audio muxing in `stitch.ts`.

## Sume (default render provider)

Sources (checked 2026-10-28): https://www.sume.com/llms.txt, /docs/quickstart, /docs/authentication, /docs/jobs, /docs/video, /docs/models, /docs/uploads, /docs/billing, /pricing, /compare/seedance-2-5-price, /compare/wan-3-0-price.

- **Base** `https://api.sume.com`, **auth** `Authorization: Bearer ${SUME_API_KEY}` (keys from Dashboard → API keys; a per-key spend limit can be set there).
- **Submit** `POST /v1/video-router/generate` with `model` (`wan-3.0`, `seedance-2.5`, ...), `prompt`, `duration`, `resolution`, `aspect_ratio`, `reference_image_urls` (1–10), `image_url`/`end_image_url`, `generate_audio`, plus an `Idempotency-Key` header. Images: `POST /v1/image-router/generate` (`model`, `prompt`, `aspect_ratio`). Both answer 202 with `data.job.id`, `status_url`, `result_url`.
- **Poll** `status_url` until `terminal`; `sume_status` is queued / processing / completed / failed / canceled; wait `next_poll_after_seconds`. **Result** `result_url` → `result.artifacts[0].url`. A failed job's result answers 409 `job_failed` with the reason. Failed and canceled jobs are refunded. Don't resubmit a slow job: check it again by id.
- **Uploads** `POST /v1/files/generate-upload-url { content_type, size_bytes, filename }` → PUT the bytes to `upload_url` with exactly `upload_headers` (no API key) → use `public_url`.
- **Errors**: `{ error: { code, message, retryable, retry_after_seconds } }`. 402 insufficient_funds, 429 queue_full / rate_limited (retried), 403 api_key_spend_limit_exceeded.
- **Prices** (provider list price, 0% markup; no estimate endpoint, so they live in `budget.usdPerSecond`): Wan 3.0 $0.05 / $0.10 / $0.20 per second at 480p / 720p / 1080p (the same as Higgsfield's API); Seedance 2.5 $0.1028 / $0.2312 / $0.5686 (about half Higgsfield's API list). Seedream 5.0 Lite stills $0.0339. `GET /v1/video-router/models/{id}` returns live capabilities and pricing.

## TwelveLabs

Sources: https://docs.twelvelabs.io/v1.3/llms.txt, `/docs/get-started/migration-guides/pegasus-1-5-to-1-6.md`, `/docs/guides/analyze-videos-and-images/structured-responses.md`, `/sdk-reference/python/upload-files/direct-uploads.md`; SDK `twelvelabs-js` 1.3.6 types.

- API v1.3, header `x-api-key`. Node SDK `twelvelabs-js` (`TwelvelabsApiClient`).
- **Assets**: `client.assets.create({ method: "direct", file })` (≤200 MB local) or `{ method: "url", url }` (≤4 GB). Poll `client.assets.retrieve(id)` until `status === "ready"` (or `failed`).
- **Analyze**: `client.analyze({ modelName: "pegasus1.6" | "pegasus1.5", video: { type: "asset_id", assetId }, promptV2: { inputText }, responseFormat: { type: "json_schema", jsonSchema }, maxTokens })` → `data` (text/JSON string), `finishReason`. Pegasus 1.6 is a drop-in model-name change from 1.5 and adds better entity recognition and segmentation. Batch analysis still needs 1.5. Requests without a model name use 1.5.
- **Search** (Marengo, needs an index): `POST /v1.3/search` multipart with `index_id`, `query_text`, `search_options` (visual/audio/transcription). This is the reference project's "interrogate" feature. We don't use it in v0.
- Pegasus watches and **listens**, so it hears the voiceover even when the platform has no subtitles. Claude only sees frames plus the subtitle transcript.

## Claude via OpenRouter

Sources: https://openrouter.ai/docs/api-reference/chat-completion, https://openrouter.ai/api/v1/models (checked 2026-10-21). Switched from the Anthropic SDK on 2026-10-21 at Michael's request.

- `POST https://openrouter.ai/api/v1/chat/completions`, `Authorization: Bearer ${OPENROUTER_API_KEY}`. Plain `fetch`, no SDK. Retries 429/5xx with backoff.
- Model `anthropic/claude-opus-5.5` ($4 / $20 per MTok, 1M context, text + image input). Also listed: `anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, `anthropic/claude-fable-5.1`. All list `structured_outputs` and `reasoning` as supported parameters.
- Structured output: `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`, schema from `z.toJSONSchema`. The reply is validated with the same Zod schema.
- Reasoning: `reasoning: { effort }` from `claude.effort` (`max` is sent as `xhigh`).
- Images: OpenAI-style `image_url` parts with `data:image/jpeg;base64,...` URLs, each preceded by a timestamp text part.
- Cost: `usage.cost` from the response when present, otherwise tokens × the price table in `src/lib/claude.ts`. Logged under `openrouter` in `costs.json`.
- Refusals: `message.refusal`, `native_finish_reason: "refusal"` or `finish_reason: "content_filter"` raise `ClaudeRefusalError`. Anthropic's server-side fallback beta isn't available through OpenRouter, so `claude.useFallbacks` was removed.
