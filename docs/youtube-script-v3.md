# YouTube script v3: copy TikTok Shop videos that sell (agent-first, 2026-12-07)

Type: use case video (cold Browse viewers). About 880 spoken words, about 5:50.
Flow (Michael, 2026-12-07): hook with an open loop, the result first, how it works (formats, not content), setting it up as a Claude Code plugin, then the automation idea and the outro.
Running example: Nerdy Nuts. Original: @nerdynuts hands-only "slime" spoon demo, about 324,000 views (https://www.tiktok.com/@nerdynuts/video/7622072947846450463). Remake: Avalanche Peanut Butter Treat (about 79,500 sold), Seedance 2.5 on Sume, `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat`.

What changed from v2: the project is agent-first now. Claude watches the video itself (no TwelveLabs), writes the script itself, and there's no command or mock mode. The video now shows prompts in Claude Code, a cost check, and a setup section for the plugin.

## Packaging (lock before recording)

- **A, outcome-led (working title, fits this hook):** "Copy the TikTok Shop Videos That Actually Sell (With AI)". Thumbnail: sales table with one row circled, arrow to a phone showing the remake.
- **B, scenario-led:** "A 9-Second Spoon Video Got 324K Views. I Remade It With AI". Thumbnail: original and remake side by side, text "same video?"

## Before recording

1. **Sign the Apify MCP connector in to a paid Apify plan.** On the Free plan, the find Actor only returns data someone else requested that day, so the find shot comes back empty.
2. **Get the slime video into the find results.** It's from March, so it isn't in the last 30 days. Ask for `month: "2026-03"` on camera, or pick the top copyable video from a current search as the running example.
3. **Decide on a live render.** Either do one real agent-first run on camera (it also tests the Sume steps end to end, for about 2.50 USD, and needs `SUME_API_KEY` exported), or stop at the cost check and cut to the Nov 5 render.
4. **Make the repo installable for viewers** before the video goes out: public, or moved to Apify's GitHub, with a LICENSE. For recording, installing from your private repo works for you.
5. **Confirm two lines during the run:** "about 15 minutes" (time the real run) and the TikTok crackdown on unoriginal affiliate posts (find a source, or soften the line).
6. Your voice: record the screens first if it's still rough.

## Script

<!-- HOOK -->
You're promoting products on TikTok Shop, and every new video means filming, acting, and editing it yourself. Starting from a blank page won't tell you which idea sells. The videos already selling that product will, and a Claude Code plugin built on Apify can copy their format with AI in about 15 minutes. Here's how.

<!-- THE RESULT FIRST -->
Here's the result first. On the left is a real Nerdy Nuts video: nine seconds of a spoon lifting peanut butter out of a jar, at about 324,000 views. On the right is the remake. Same idea, same pacing, new hands, and the real jar label. Nobody filmed it.

It works because that video is a format, not a person. No face, no voice, just a spoon and a joke, and a format is something AI can copy. Every step runs through Apify MCP server, so the same prompts work in your own AI agent, and there's one in the description. Seeing each step is what tells you what to ask for, so let's get into it.

[DESCRIPTION: Use the Apify Actor lergassy/tiktok-shop-videos-scraper to list the TikTok Shop videos that sold the most in the last 30 days for this product: <TikTok Shop product link>. Leave out AI-generated videos. Show the top 15 with the creator, estimated sales, views, and a link to each video.]

<!-- FIND -->
It starts with the find skill. In Claude Code, I paste a TikTok Shop link and ask for the videos selling the most. Behind that prompt, Claude runs an Actor from Apify Store that returns every shoppable video for that product, ranked by estimated sales, with views and whether it also ran as paid promotion. It leaves out anything TikTok flags as AI-generated, because we want formats real creators proved.

This ranking is the most important step in the whole workflow. Views alone will fool you. Plenty of videos pull huge numbers and sell almost nothing, because people came for the creator, not the product. Sorting by sales means every video you copy has already gotten people to tap the orange cart, so everything you spend on AI later goes into a format with proof behind it.

<!-- FORMATS, NOT CONTENT -->
From that list, you're picking a format, not a video. A voiceover over product shots, a skit, or a hands-only demo all copy well. A video that only works because of who's in it doesn't. Copying the format means the hook, the beat order, the pacing, the framing, and the text style. Never the footage, the audio, or the person.

<!-- COPY -->
The second skill does the copying, and it only needs two things: the video link and the product. That can be the product the video sells, or your own, from any product page. Our spoon video sold a seasonal flavor that's since been pulled, so we're using Avalanche, a flavor that's still selling, with about 79,500 sold.

First, Claude reads the listing through Apify and writes a product brief. It spells out exactly what's printed on the label and lists the claims the video must never make. For a peanut butter treat, that means no "healthy," no "high protein," and no "keto." That list is what keeps the remake honest.

Then Apify pulls the original video, and Claude watches it frame by frame. It writes down the hook, every beat with timestamps, the camera, and the framing: one continuous close-up at chest height, hands only, no voice. From that, it writes the remake. Same structure, new words. The caption becomes "POV: people keep calling you slime but you're literally just a lil dessert."

Before it spends anything, it shows you every prompt and what the render will cost, and waits for your OK.

<!-- RENDER -->
The video renders on Sume with Seedance 2.5. First come a few stills: the hands, the empty room, and an opening frame with the real Avalanche jar in it. That opening frame matters more than it looks. If the product isn't in the first frame, the model invents its own packaging.

Then the whole video comes out as one continuous take, and you add the caption in TikTok's text tool. It isn't perfect. Our first take showed the side of a face, so we locked the reference to hands only, and the neon sign in the back drifts. Judge a format on a few takes, not one. And almost all of the cost is the video model. The data that decides what to copy is a sliver of it.

<!-- SETUP -->
Setting it up takes three things. Connect Apify MCP server, which is how Claude gets the TikTok Shop data. Add your Sume API key, which is what renders the video. Then add the plugin in Claude Code with two commands, and both skills show up. The exact commands are in the description.

[DESCRIPTION: Setup: 1) claude mcp add --transport http apify https://mcp.apify.com 2) export SUME_API_KEY=<your key> 3) /plugin marketplace add 0xmerkle/winning-video-recreator 4) /plugin install tiktok-shop-videos@winning-video-recreator. Project: https://github.com/0xmerkle/winning-video-recreator]

<!-- AUTOMATION IDEA -->
And because these are skills, not a fixed app, you can take them further. Keep a list of the products you promote, have your agent run the find skill every week, and have remakes of the new top sellers waiting for you. Keep yourself in that loop, though. TikTok has been cracking down on unoriginal, repetitive affiliate posts, so review every remake, check every claim against the listing, and add TikTok's AI-generated content label. Nothing here posts on its own.

<!-- OUTRO -->
So the next video you post for a product you promote doesn't mean filming, acting, and editing it yourself. It starts from one that's already selling, remade for your product. To run your first search, create an Apify account from the link below, and grab the plugin from the description.

## Capture list

**Clips we already have** (from `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat/videos/tiktok_7622072947846450463/`):

| # | Clip | Path |
|---|---|---|
| C1 | Original video | Record it playing on its TikTok page with the handle visible. Don't use the downloaded file |
| C2 | The remake | `final.mp4` |
| C3 | First take, with the face | `render/first-take-with-face/final.mp4` |
| C4 | Opening frame | `render/opening-frame.png` |
| C5 | Hands still | `render/cast-Maya.png` |
| C6 | Empty room still | `render/set.png` |
| C7 | Packshot | `assets/products/nerdy-nuts-avalanche-peanut-butter-treat/photo-2.jpg` |

**Screen recordings to make** (Claude Code with the plugin loaded):

| # | What | Used in |
|---|---|---|
| S1 | The find prompt with a TikTok Shop link, and the results table | Find |
| S2 | The TikTok Shop Videos Scraper page in Apify Store | Find |
| S3 | The Avalanche listing on TikTok Shop, showing 79.5K sold | Copy |
| S4 | The copy prompt with the video link and the product link, then Claude writing the product brief (label text and banned claims) | Copy |
| S5 | A contact sheet of the original, then `breakdown.md` | Copy |
| S6 | `script.md` with the new caption | Copy |
| S7 | Claude's cost check message with the prompts (blur the dollar amounts) | Copy |
| S8 | The render starting (just the start, then cut) | Render |
| S9 | Setup: adding Apify MCP server, the key (blurred), the two plugin commands, both skills listed | Setup |
| S10 | TikTok's upload screen with the AI-generated content toggle, on a test draft you don't post | Automation idea |

**Talking head:** the hook, "It works because that video is a format…", the ranking paragraph, "you're picking a format, not a video…", the setup intro, the automation idea, and the outro.

## Facts used (for the editor and fact-check)

- Original: 324,200 plays and a 9-second runtime (Apify TikTok Video Scraper, 2026-12-07), single continuous close-up, hands only, no voice, POV caption.
- Avalanche: about 79.5K sold on the listing. Label text and banned claims from the Nov 5 product brief.
- Cost: almost all of a run is the Sume render. The Apify calls cost cents. No dollar amounts on camera.
- Actors: `lergassy/tiktok-shop-videos-scraper` (shoppable videos ranked by estimated revenue), `trakk/tiktok-shop-search-scraper` (listings), `clockworks/tiktok-video-scraper` (the original video), `apify/web-fetch` and `apify/e-commerce-scraping-tool` (your own product page).
- To confirm: "about 15 minutes" and the TikTok crackdown line.
