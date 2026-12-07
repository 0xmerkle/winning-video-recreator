# Rendering on Sume

Sume runs the image and video models: Seedance 2.5 and Wan 3.0 for video, and Seedream and Nano Banana for stills. You call its API with curl. Docs: https://www.sume.com/llms.txt

## The key

The key comes from the `SUME_API_KEY` environment variable, which the user exports in their shell before starting Claude Code. Check it without printing it:

```bash
[ -n "$SUME_API_KEY" ] && echo "SUME_API_KEY is set" || echo "SUME_API_KEY is missing"
```

Never echo the key, write it to a file, or put it anywhere but the `Authorization` header. Never read `.env` files to find it. If it's missing, ask the user to run `export SUME_API_KEY=...` in the terminal they start Claude Code from, then restart the session.

## How every call works

- Base URL `https://api.sume.com`, header `Authorization: Bearer $SUME_API_KEY`.
- Write each request body to a file in `render/` and send it with `-d @file`. That saves the exact request and avoids quoting problems.
- Send an `Idempotency-Key` header on every submit. Use the same key when you retry the same request, so a retry never charges twice. Use a new key when the request changes.
- Responses may wrap their fields in `data`.
- Log every job in `render/jobs.md`: what it is, the job ID, the status URL, the result URL, and the final file. Never resubmit a job that's still running. Check it again by its status URL.

## Upload a local file

The packshot (and any local image) must be uploaded to get a URL the models can read:

```bash
F=remakes/products/<slug>/photo-1.jpg
SIZE=$(wc -c < "$F" | tr -d ' ')
curl -sS https://api.sume.com/v1/files/generate-upload-url \
  -H "Authorization: Bearer $SUME_API_KEY" -H "Content-Type: application/json" \
  -d "{\"content_type\":\"image/jpeg\",\"size_bytes\":$SIZE,\"filename\":\"photo-1.jpg\"}"
```

Then PUT the file to `upload_url` with exactly the headers in `upload_headers` and no API key, and use `public_url` from then on:

```bash
curl -sS -X PUT "<upload_url>" -H "<each upload header>" --data-binary @"$F"
```

## Make a still

```bash
curl -sS https://api.sume.com/v1/image-router/generate \
  -H "Authorization: Bearer $SUME_API_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: <run>-still-<name>-v1" \
  -d @remakes/<run>/render/request-still-<name>.json
```

The body: `{ "model": "seedream-5-lite", "prompt": "...", "aspect_ratio": "9:16" }`. For the opening frame use `"model": "nano-banana-2.1"` and add `"image_urls": [set, people..., packshot]`.

## Make the video

```bash
curl -sS https://api.sume.com/v1/video-router/generate \
  -H "Authorization: Bearer $SUME_API_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: <run>-take-<model>-v1" \
  -d @remakes/<run>/render/request-take.json
```

The body:

```json
{ "model": "seedance-2.5", "prompt": "<the take prompt>", "duration": 10, "resolution": "720p", "aspect_ratio": "9:16", "generate_audio": true, "image_url": "<opening frame URL>" }
```

Send `image_url` (the opening frame) and never `reference_image_urls` with it. Sume refuses the two together for both models. Use `"model": "wan-3.0"` for the cheaper model.

## Wait for a job

Every submit answers 202 with the job ID, `status_url` and `result_url`. Poll the status URL until `terminal` is true, waiting `next_poll_after_seconds` between checks:

```bash
curl -sS -H "Authorization: Bearer $SUME_API_KEY" "<status_url>"
```

`sume_status` goes queued, processing, then completed, failed or canceled. Stills take under a minute. A video takes about 5 minutes, so poll it from a background command. Then read the result and download the file:

```bash
curl -sS -H "Authorization: Bearer $SUME_API_KEY" "<result_url>"     # result.artifacts[0].url
curl -sSL -o remakes/<run>/render/take.mp4 "<artifact URL>"
```

A failed job's result answers 409 `job_failed` with the reason. Failed and canceled jobs are refunded.

## Errors

| Status | Meaning |
|---|---|
| 401 | The key is missing or wrong |
| 402 `insufficient_funds` | Top up in the Sume dashboard |
| 403 `api_key_spend_limit_exceeded` | The key's spend limit is reached. Ask the user before they raise it |
| 429 `rate_limited` or `queue_full` | Wait `retry_after_seconds` and retry with the same idempotency key |
| A job fails with "exceeds frequency limit" | Sume's upstream rate limit. It's refunded. Retry later, or use Wan 3.0 |

## Prices (list price, checked November 2026)

| Model | Price |
|---|---|
| Seedance 2.5 | 0.10 / 0.23 / 0.57 USD per second at 480p / 720p / 1080p, 4 s minimum, 30 s maximum |
| Wan 3.0 | 0.05 / 0.10 / 0.20 USD per second, 2 s minimum, 30 s maximum |
| Seedream 5 Lite still | about 0.034 USD |
| Nano Banana 2.1 still | about 0.04 USD |

A 10-second Seedance take at 720p is about 2.31 USD. With three stills, a remake is about 2.45 USD. Live prices: `GET /v1/video-router/models/{model}`.
