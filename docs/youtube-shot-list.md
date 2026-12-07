# Shot list: copy TikTok Shop videos that sell

Goes with `youtube-script-draft.md` (v2 hook). Each block shows what you say, then what's on screen.

- **Talking head** means you on camera.
- **Screen** means a screen recording you capture.
- **Clip** means a file we already have.

Times are rough, at about 150 words per minute.

`$RUN` = `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat/videos/tiktok_7622072947846450463`

## Capture list (record these before the edit)

| # | What | How | Status |
|---|---|---|---|
| S1 | Claude Code: paste the Nerdy Nuts shop link, ask for the videos selling the most, `find` runs and prints the top 15 | Screen, terminal | **Not recorded yet.** The only finds on disk are Bloom. Running it costs about 0.07 USD |
| S2 | The Actor's page in Apify Store (`lergassy/tiktok-shop-videos-scraper`): input with shop, country, last 30 days | Screen, browser | To record |
| S3 | The Avalanche listing on TikTok Shop (title, 79.5K sold, photos) | Screen, browser | To record |
| S4 | Claude Code: the `copy … --mode mock` command running, then the mock log with the prompt and the cost line | Screen, terminal | To record (you can re-run the mock for free on the same run) |
| S5 | `config/products/nerdy-nuts-avalanche-peanut-butter-treat.json` open, scrolled to `labelText` and `forbiddenClaims` | Screen, editor | To record |
| S6 | `$RUN/breakdown.md` open, scrolling through the beats and timestamps | Screen, editor | To record |
| S7 | `$RUN/script.md` open, new caption highlighted | Screen, editor | To record |
| S8 | `render --mode live` starting in the terminal | Screen, terminal | To record (don't re-render: just show the command and cut) |
| S9 | Run `summary.md` or `costs.json`, showing spend per service | Screen, editor | To record. Blur or crop the dollar amounts; say the 3% ratio instead |
| S10 | Apify sign-up page and the project link (repo or guide) | Screen, browser | Waiting on the project link |

| # | Clip we have | Path |
|---|---|---|
| C1 | Original Nerdy Nuts video | `$RUN/../../download/tiktok_7622072947846450463.mp4` (only for analysis. See note below) |
| C2 | Final remake (hands only) | `$RUN/final.mp4` |
| C3 | First take with the face showing | `$RUN/render/first-take-with-face/final.mp4` |
| C4 | Opening frame (hands only) | `$RUN/render/opening-frame.png` |
| C5 | Hands reference still | `$RUN/render/cast-Maya.png` |
| C6 | Empty set still | `$RUN/render/set.png` |
| C7 | Opening frame from the first take (with face) | `$RUN/render/first-take-with-face/opening-frame.png` |
| C8 | Free mock render | `$RUN/render/mock/final.mp4` |
| C9 | Product packshot | `assets/products/nerdy-nuts-avalanche-peanut-butter-treat/` |

**Showing the original creator's video:** play it inside the TikTok app or page in a screen recording (with the handle visible), not the downloaded MP4. Keep it short, and only show it next to the remake for comparison. That keeps the downloaded file as analysis-only, which is what the project rules say.

---

## HOOK (0:00–0:35)

> You're promoting products on TikTok Shop, and every month more brands start selling there and more affiliates show up posting about the exact same products.

- **Talking head**, tight framing.
- Overlay: a fast scroll of TikTok Shop videos for one product (screen recording of TikTok search for a common product, faces blurred if needed).

> You can try to win on quality and come up with every video idea yourself, from scratch.

- **Talking head.**
- Overlay: a blank notes doc with a blinking cursor, titled "video ideas".

> Or you can find the videos that are already selling, copy the format, and remake it with AI.

- **Split screen:** original (C1, via TikTok page) on the left, remake (C2) on the right, both playing. This is the thumbnail moment, so hold it about 2 seconds.

> A pipeline built on Apify, TwelveLabs, and Claude Code does exactly that, so every video you post starts from a format that's already made sales. Here's how.

- Three logos pop in one by one (Apify, TwelveLabs, Claude Code), then cut to talking head on "Here's how."

## BRIDGE (0:35–1:05)

> Take this one. Somebody filmed 10 seconds of a spoon lifting peanut butter out of a jar, and it's sitting at 323,000 views.

- **Full screen:** the original playing on the TikTok page (C1 via screen recording). Callout on the view count: "323.7K".

> No face, no voice, just a format, and a format is something AI can copy.

- Same clip, freeze on a frame. Three labels animate in: "no face", "no voice", "one shot".

> The whole thing runs from Claude Code in one project folder. If you'd rather pull the sales data straight into your own AI agent, connect Apify MCP server and use the prompt in the description.

- **Screen:** Claude Code open in the project folder (start of S1).
- On "Apify MCP server": a lower third with `mcp.apify.com` and "prompt in the description ↓".

> It's worth seeing each step first, though, because that's what tells you what to ask for. Let's get into it.

- **Talking head.**

## FIND (1:05–1:50)

> Start with the brand you want to promote. We're using Nerdy Nuts, a company that sells peanut butter treats on TikTok Shop.

- **Screen:** Nerdy Nuts shop page on TikTok Shop (S3, shop view first).

> I open Claude Code in the project folder, paste their shop link, and ask it to find the videos selling the most.

- **Screen:** S1, pasting the link and typing the request. Speed up the wait.

> Behind that prompt, Claude runs an Actor from Apify Store that scrapes TikTok Shop videos. It takes the shop, a country, and a time window, here the US and the last 30 days…

- **Screen:** S2, the Actor page, zoom into the input fields (shop, country US, period last 30 days).

> …and returns every shoppable video ranked by estimated sales, with views and whether it was also boosted as an ad.

- **Screen:** S1, the top-15 table in the terminal. Highlight the revenue column, then the views column, then the ad flag.

> We drop anything TikTok has flagged as AI-generated, because we want formats real creators proved.

- Same table. Callout: "AI-generated videos filtered out".

> This ranking is the most important step in the whole workflow. Views alone will fool you.

- **Talking head**, slower delivery.

> Plenty of videos pull huge numbers and sell almost nothing, because people came for the creator, not the product.

- **Screen:** the table again, sorted by views. Circle a high-view, low-revenue row (pick one from your real S1 output).

> Sorting by sales means every video you copy has already shown it can get people to tap the orange cart, so everything you spend on AI later goes into a format with proof behind it.

- Re-sort by revenue and circle the top row. Small orange cart icon on "orange cart".

## PICK (1:50–2:30)

> From that list, pick a format you can copy without the original creator. A voiceover over product shots, a skit, or a hands-only demo all travel well. A video that only works because of one person's face doesn't.

- **Talking head**, with three small labels popping in as you list them: "voiceover", "skit", "hands-only demo". On "one person's face", show a red ✕ label.

> The one we're taking is 10 seconds long and hands only: one continuous close-up of a spoon pulling a stretchy scoop out of the jar, and a caption joking that everyone thinks it's slime.

- **Full screen:** the original again (C1 via TikTok page), from the start.

> There's a catch. TikTok doesn't tell you which product a video links to, and this one sold a seasonal flavor that's since been pulled.

- **Talking head.** Overlay: "product link: ?".

> So Claude checks the brand's current listings with a second Actor that reads TikTok Shop products, and we pick a flavor that's still selling: Avalanche, with about 79,500 sold.

- **Screen:** Claude Code listing Nerdy Nuts products with sold counts, then cut to S3 (Avalanche listing), with a callout on "79.5K sold".

## COPY (2:30–3:35)

> Now the copy itself. One command takes the video link and the product link, and it runs in mock mode first, which doesn't render anything yet.

- **Screen:** S4, the `copy <url> --product <link> --mode mock` command. Highlight `--mode mock`.

> First it builds a product brief from the listing. Claude reads the title, the variants, and the photos, writes down exactly what's printed on the label…

- **Screen:** S5, scroll to `labelText`. Put the packshot (C9) next to it so the label lines match.

> …and lists the claims the video must never make. For a peanut butter treat, that means no "healthy," no "high protein," and no "keto," even though people say that about peanut butter all the time. That list is what keeps the remake honest.

- **Screen:** S5, `forbiddenClaims` highlighted, with a strike-through on each word as you say it.

> Then Apify's TikTok Scraper pulls the original video, and TwelveLabs watches it and listens to it.

- **Screen:** terminal lines for scrape → download → TwelveLabs (from S4), sped up.

> The breakdown comes back with the hook, every beat with timestamps, the camera, the framing, and the caption style: one continuous chest-height close-up, hands only, no voice.

- **Screen:** S6, `breakdown.md` scrolling. Highlight "continuous", "hands only", "no voice".

> Claude turns that into a new script for Avalanche. Same structure, new words. The caption becomes "POV: people keep calling you slime but you're literally just a lil dessert."

- **Screen:** S7, `script.md`, caption highlighted. Show the old caption next to it for a beat.

> Mock mode prints the exact prompt the video model will get and what the live render will cost, so you can fix anything before you pay for it.

- **Screen:** S4, the mock log scrolled to the take prompt, then to the cost line (crop or blur the dollar figure). Optionally a second of C8 (mock render) to show it's a placeholder.

## RENDER (3:35–4:40)

> Once the script looks right, render it live. The video model runs on Sume, and we're using Seedance 2.5.

- **Screen:** S8, `render --mode live`. Cut on Enter.

> Before the video, it makes a few stills: a reference photo of the hands, the empty room, and an opening frame with the real Avalanche jar in it.

- Three stills in a row, popping in on each noun: C5 (hands), C6 (room), C4 (opening frame).

> That opening frame does more than it looks like. If the product isn't in the first frame, the model tends to invent its own packaging, and you get a jar that doesn't exist.

- C4 full screen, push in on the jar label. Next to it, C9 packshot for comparison.

> Then the whole video comes out as one continuous take, and the caption gets burned in on top. Here it is next to the original. Same idea, same pacing, a new pair of hands, and the Avalanche jar with its real label.

- **Split screen:** original (C1 via TikTok page) left, remake (C2) right, playing in sync from the start. Let both run the full 10 seconds with the remake's audio.

> It isn't perfect. Our first take showed the side of a face for two seconds, so we locked the reference to hands only.

- C3 (first take with face), first two seconds, with a circle around the face. Then C7 next to C4 to show the change.

> And keep an eye on the neon sign in the back, because it drifts. Judge a format on a few takes, not one.

- C2, slowed to half speed at the moment the sign turns into letters, with a circle around it.

## COST (4:40–4:55)

> Across the whole run, the scraping, the breakdown, and the script came to about 3% of the bill. Nearly everything else was the video model. That small slice is the part that decides where the rest goes.

- Simple bar graphic: one bar split 3% (Apify + TwelveLabs + Claude) and 97% (video model). No dollar amounts. Optionally S9 behind it, blurred.

## BEFORE POSTING (4:55–5:10)

> Before you post, do two things. Add TikTok's AI-generated content label, and check every claim against the listing.

- **Screen:** TikTok's upload screen with the AI-generated content toggle (record it on a test draft, don't post). Then S5's `forbiddenClaims` for a second.

> Nothing here posts on its own, so that part stays with you.

- **Talking head.**

## OUTRO (5:10–5:40)

> So as more affiliates crowd into TikTok Shop, you're not guessing what to film.

- Same scroll overlay as the hook's first line, to make the mirror visible.

> The next video that starts selling a product you promote shows up at the top of the sales ranking, and your own version of the format is ready before your next post.

- S1 table with the top row circled, then quick cut to C2 playing.

> To run your first search, create an Apify account from the link below, and grab the project from the description.

- **Talking head**, with S10 (Apify sign-up) as a lower-third card and "link below ↓".
