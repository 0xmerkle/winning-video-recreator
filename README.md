# winning-video-recreator

Copy TikTok Shop videos that already sell. Find the videos earning the most, work out why one works, and remake its format with AI for the product it sells or for your own product.

This is a Claude Code plugin with two skills. There's no code to install. Claude does each step itself, using the Apify MCP server for the data and Sume for the video.

- **find-selling-videos** finds the TikTok Shop videos that sell, ranked by revenue, by product, shop, keyword, creator or category.
- **copy-video-format** takes a TikTok video URL and a product, and remakes the video's format with new AI people. The product can be the one the video sells (a TikTok Shop link) or your own (any product page, or photos).

```
find (Apify) ─► pick one ─► product brief (Apify) ─► original video (Apify) ─► breakdown (Claude watches the frames)
            ─► script and prompts (Claude) ─► cost check ─► stills and one take (Sume: Seedance 2.5 or Wan 3.0) ─► final.mp4
```

Posting is manual. Nothing is ever posted automatically.

## Setup

1. Put `ffmpeg` and `ffprobe` on your PATH. `yt-dlp` and a local Whisper (for example `mlx_whisper`) help but aren't required.
2. Add the Apify MCP server and sign in when asked:
   ```bash
   claude mcp add --transport http apify https://mcp.apify.com
   ```
3. Get a Sume API key and export it in the terminal you start Claude Code from:
   ```bash
   export SUME_API_KEY=...
   ```
4. Add the plugin in Claude Code:
   ```
   /plugin marketplace add <owner>/winning-video-recreator
   /plugin install tiktok-shop-videos@winning-video-recreator
   ```
5. Ask for what you want, for example "find the TikTok Shop videos selling the most for this product" or "copy this TikTok for my product: <video URL> <product page>".

Results go in `remakes/` in the folder you work in. Claude shows the prompts and the cost before anything is spent on Sume.

## What it costs

| Step | Cost |
|---|---|
| Finding videos | about 0.10 USD per search (Apify). Needs a paid Apify plan: on the Free plan the Actor only returns data someone already requested that day |
| Product brief | about 0.005 USD for a TikTok Shop listing, 0.0015 to 0.01 USD for a product page (Apify) |
| The original video and subtitles | under 0.01 USD (Apify) |
| Breakdown and script | nothing extra; Claude does them in your session |
| Stills | about 0.04 USD each, usually three (Sume) |
| The take | Seedance 2.5 at 720p about 0.23 USD per second; Wan 3.0 about 0.10 USD per second (Sume) |

A 10-second remake on Seedance comes to about 2.50 USD in total.

## Working on the skills

Clone the repo and start Claude Code with `claude --plugin-dir .` to load the skills from your checkout. Check the plugin with `claude plugin validate .`. The old TypeScript pipeline is in `archive/cli-pipeline-2026-12-07.tar.gz`.
