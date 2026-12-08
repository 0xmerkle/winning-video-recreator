# winning-video-recreator: spec (v2, 2026-12-07)

Video idea: Claude Code copies TikTok Shop videos that already work. The user picks the videos worth copying, and Claude works out why each one works and remakes its format with AI for the product it sells or for the user's own product. These are organic videos, so don't call them "ads" in naming or copy.

## The scenario

A TikTok Shop affiliate or seller wants more videos like the ones already selling.

1. Pick five to ten videos worth copying for a product you already sell. A person judges this better than a ranking, so finding videos isn't automated (cut 2026-12-08).
2. Choose the product: the one the videos sell, or the user's own.
3. Get each video and work out why it works.
4. Remake each one closely with AI for that product.
5. Post them on your own account. Posting is manual and out of scope.

## Decisions

- **Agent first, no project code (2026-12-07).** The repo is a Claude Code plugin with one skill. The agent does every step itself: the Apify MCP server for data, its own eyes for the breakdown, its own writing for the script, and curl calls to Sume for rendering. The old TypeScript CLI is in `archive/cli-pipeline-2026-12-07.tar.gz` and in git history.
- **One skill.** `copy-video-format` needs only a TikTok video URL and a product. The `find-selling-videos` skill (ranking videos by TikTok Shop revenue) was removed on 2026-12-08; it is in git history (v0.3.0).
- **The remake promotes the product the user names:** the product the original sells (its TikTok Shop listing, since TikTok doesn't expose a video's linked product), or the user's own (a product page or photos). Never a saved product the user didn't name.
- **Apify MCP for all web data.** Listings: `trakk/tiktok-shop-search-scraper`. The original video: `clockworks/tiktok-video-scraper`. Product pages: `apify/web-fetch` first, `apify/e-commerce-scraping-tool` if blocked. New data steps go in the skills as Apify MCP steps, not as code.
- **Breakdown by the agent.** Contact sheets from ffmpeg plus subtitles or a local Whisper transcript. This replaced TwelveLabs; on tests the frame review caught the lens, who filmed, the joke and the cuts that TwelveLabs missed.
- **Script by the agent.** The writing rules that used to live in the code's prompts are in `skills/copy-video-format/references/writing-rules.md`. This replaced the OpenRouter call.
- **Render on Sume,** called with curl. One candid still per person, a set still, an opening frame with the real packshot, then one continuous take from that frame. Seedance 2.5 by default, Wan 3.0 as the cheaper option. The agent shows the prompts and the cost and waits for an OK before the first paid call.
- **On-screen text in TikTok's editor.** Many ffmpeg builds can't draw text, and native TikTok text looks right. The agent writes `captions.md` with the text and timing.
- **Keys.** Apify through the MCP server's sign-in. Sume through the `SUME_API_KEY` environment variable, never printed. No `.env` files are read.
- **TikTok only.** No account watching, scheduled runs or posting (cut 2026-11-05 to keep the flow small enough to explain).

## Recreation

- Copy closely: the same hook pattern, beat order, pacing, shot composition, on-screen text style and look, with the product swapped in.
- New words for the script, close in structure and tone. Claims only from the listing, the page or the user.
- New AI people, never a likeness of the original creator.
- No original footage or audio in the output, and none of it is sent to Sume.
- Generated videos carry TikTok's AI-generated content label when posted.
