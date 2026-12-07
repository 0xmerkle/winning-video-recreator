# Breaking down the original video

You watch the video yourself: frames on contact sheets plus the transcript. On earlier tests this caught what an AI video analyzer missed, like the 0.5x lens, who was filming, the joke and the jump cuts.

The original stays in `remakes/<run>/original/` and is only used for analysis. It never goes to the video model, and none of its footage or audio ends up in the remake.

## 1. Get the video and its subtitles

Run `clockworks/tiktok-video-scraper` with `call-actor`:

```json
{ "postURLs": ["<TikTok video URL>"], "shouldDownloadVideos": true, "downloadSubtitlesOptions": "DOWNLOAD_SUBTITLES" }
```

It costs under 0.01 USD. Read the row with `get-dataset-items` and save it as `original/scrape.json`. The useful fields: `text` (the caption), `authorMeta.name`, `playCount`, `videoMeta.duration`, `mediaUrls[0]` (the stored MP4) and `videoMeta.subtitleLinks`.

Download the MP4:

```bash
curl -sSL -o remakes/<run>/original/video.mp4 "<mediaUrls[0]>"
```

If that fails, use `yt-dlp -o remakes/<run>/original/video.mp4 "<TikTok video URL>"`.

## 2. Make contact sheets

Two frames per second, 12 frames (6 seconds) per sheet, in reading order:

```bash
mkdir -p remakes/<run>/original/frames
ffmpeg -loglevel error -y -i remakes/<run>/original/video.mp4 -vf "fps=2,scale=320:-1,tile=4x3" remakes/<run>/original/frames/sheet-%02d.jpg
```

Sheet 1 covers 0 to 6 s, sheet 2 covers 6 to 12 s, and so on. Each tile is 0.5 s after the one before it. Find the hard cuts with:

```bash
ffmpeg -hide_banner -i remakes/<run>/original/video.mp4 -vf "select='gt(scene,0.3)',showinfo" -f null - 2>&1 | grep -o "pts_time:[0-9.]*"
```

## 3. Get the words

Use the subtitles from the scrape if there are any. Otherwise transcribe locally, for free, with word timings:

```bash
mlx_whisper remakes/<run>/original/video.mp4 --output-dir remakes/<run>/original --output-format json --word-timestamps True
```

Any local Whisper works. A video with no speech is fine; say so in the breakdown.

## 4. Write breakdown.md

Read every sheet and the transcript, then write `remakes/<run>/breakdown.md` with:

- **Summary and format** in one line each, for example "hands-only spoon demo with a POV caption joke".
- **Hook** (the first 1 to 3 s): what's on screen, the spoken line, the on-screen text, and why it stops the scroll.
- **Beats** with timestamps: what happens, every spoken line with its speaker, and the on-screen text.
- **Shots** with timestamps: framing, camera angle and movement, lens (for example 0.5x wide), who holds the phone, camera height, where people look, how big the acting really is, the setting and the light. Note hard cuts and whether it's one continuous take.
- **People:** how many, and whether they're on camera, hands only, or behind the phone.
- **Sound:** voice type and style, music (described as a style, never a named track), sound effects, room tone.
- **Look:** phone footage or polished, color and light, caption style.
- **Product:** what's promoted, how it's shown, and when it first appears.
- **Call to action:** the words and when they come.
- **Why it works:** the two or three things the remake has to keep.
