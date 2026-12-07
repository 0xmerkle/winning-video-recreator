---
name: copy-video-format
description: Copy a TikTok Shop video's format with AI. Give it a TikTok video URL and the product to promote, either the product the video sells or your own (a TikTok Shop link, any product page, or photos). You read the data with the Apify MCP server, break the video down by watching its frames, write the new script, and render a new 9:16 video with new AI people on Seedance 2.5 or Wan 3.0 through Sume. Use when someone pastes a TikTok video and wants a remake, wants to copy a viral format for their own product, or wants to re-render or tweak an earlier remake.
argument-hint: "<TikTok video URL> <product: TikTok Shop link, product page, or photos>"
---

# Copy a video's format

Input: two things.

1. A TikTok video URL.
2. The product to promote: the same product the video sells, or the user's own.

Output: a breakdown of why the video works, a new script, and a 9:16 video with new AI people promoting that product.

You do every step yourself. The Apify MCP server gets the data, you watch the video and write the remake, and Sume renders it. There is no project code to run.

```
product brief → original video → breakdown → script → prompts and cost (free) → stills → take → review
```

Everything goes in `remakes/` in the user's current folder:

```
remakes/
  products/<slug>/        product.json and the product photos
  <date>-<slug>/          one folder per remake
    original/             the original video, frames and transcript (analysis only)
    breakdown.md
    script.md
    prompts.md
    captions.md
    render/               requests, jobs.md, stills, take.mp4
    final.mp4
    costs.md
```

## Rules (always)

- **Ask for the product if it's missing.** Never reuse a saved product unless the user names it.
- **Format, not footage.** Copy the hook pattern, beat order, pacing, framing and text style. Write new words and use new AI people. Never send the original video, its frames or its audio to Sume, and never put them in the remake.
- **Organic videos.** Don't call them "ads" anywhere: file names, scripts, captions or your report.
- **Real claims only.** Product benefits come from the listing, the product page, or the user. Never invent claims.
- **Secrets.** Never open `.env` files. The Sume key comes only from the `SUME_API_KEY` environment variable, and you never print it.
- **Money.** Show the prompts and the cost estimate, and wait for the user's OK before the first paid Sume call. Ask again before anything that costs more.
- **Nothing gets posted.** Posting is manual. Remind the user to add TikTok's AI-generated content label.

## 1. Check setup

- The Apify MCP server's `call-actor` and `get-dataset-items` tools must be available. If they aren't, tell the user to run `claude mcp add --transport http apify https://mcp.apify.com` and sign in.
- `SUME_API_KEY` must be set. Check it the way [references/sume-api.md](references/sume-api.md) says, without printing it.
- `ffmpeg` and `ffprobe` must be on the PATH. `yt-dlp` and a local Whisper (for example `mlx_whisper`) help but aren't required.

## 2. Build the product brief

Follow [references/product-brief.md](references/product-brief.md).

- **The same product the video sells:** read its TikTok Shop listing with `trakk/tiktok-shop-search-scraper`. TikTok doesn't say which product a video links to, so if the user doesn't have the link, ask for it, or look at the video and the creator's shop and confirm the match. If it isn't listed any more (seasonal flavors get pulled), show the seller's current products and let the user pick. Don't guess.
- **The user's own product:** read the page with Apify's web fetch first, then `apify/e-commerce-scraping-tool` if it's blocked, then ask for photos if both fail.
- **A product from before:** reuse `remakes/products/<slug>/product.json`.

For the user's own product, check that the format fits before going on. A spoon-scooping demo works for a spread, not for a phone case. If the format's main action doesn't make sense for the product, say so and suggest a different video.

## 3. Break down the original

Follow [references/breakdown.md](references/breakdown.md): get the video and subtitles with `clockworks/tiktok-video-scraper`, make contact sheets with ffmpeg, get the words, read every sheet, and write `breakdown.md`.

## 4. Write the remake

Follow [references/writing-rules.md](references/writing-rules.md). Write `script.md`, then `prompts.md` with every still prompt, the opening frame prompt and the take prompt, then `captions.md`.

## 5. Show the prompts and the cost (free)

Before any paid call, show the user:

- The product brief's name, description and label lines.
- The script: the shots, the lines and the on-screen text.
- The take prompt from `prompts.md`.
- The cost, from the prices in [references/sume-api.md](references/sume-api.md): each still, plus the take's seconds times the per-second price. For example, three stills and a 10-second Seedance take at 720p come to about 2.45 USD. Wan 3.0 is about half the video price and looks more AI.

Wait for the user's OK.

## 6. Render

Follow [references/sume-api.md](references/sume-api.md):

1. Upload the packshot.
2. Make one still per person, then the set still. Download each into `render/`.
3. Make the opening frame from the set, the people and the packshot. Look at it before going on: the product is placed and readable, nobody looks like the original creator, and a hands-only video shows no face. Regenerate it if it's wrong. A still costs about 0.04 USD, much less than a bad take.
4. Render the take from the opening frame. It takes about 5 minutes; poll it in the background.
5. Copy `render/take.mp4` to `final.mp4`.

Write each charge to `costs.md` as it happens: the item, the model, and the price.

## 7. Review before showing anyone

1. **Look at it.** Make a contact sheet and read it:
   ```bash
   ffmpeg -loglevel error -y -i remakes/<run>/final.mp4 -vf "fps=1,scale=270:-1,tile=5x2" -frames:v 1 remakes/<run>/render/review-sheet.jpg
   ```
2. **The product:** the label is readable, stays the same size, and matches the packshot.
3. **The room and objects:** nothing appears, vanishes or multiplies mid-take.
4. **The voice:** transcribe `final.mp4` and check every line is said as written.
5. **The people** don't look like the original creator and don't look AI: no lineup facing the lens, no frozen grins, no slow floaty camera.

## 8. Change it

- **On-screen text is free to change.** Edit `captions.md`. The user adds the text in TikTok's editor.
- **A new take costs money.** Fix the prompt in `prompts.md`, say the cost, and send it with a new idempotency key. Keep the old take as `render/take-v1.mp4`.
- **Switching to Wan 3.0** reuses the stills and the opening frame. Only the take is new.
- **A face in a hands-only video:** fix the hands-only person's still and the opening frame first, then render the take again.
- **Judge a format on a few takes, not one.**

## Report back

Keep it short:

1. **The original:** the creator and the format in one line.
2. **The product:** what the remake promotes and where its info came from.
3. **The remake:** the path to `final.mp4`, the captions to add in TikTok, and anything you noticed in review.
4. **Spend:** each charge and the total, from `costs.md`.
5. **Next step:** usually "watch it", or another take.
