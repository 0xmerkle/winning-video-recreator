# YouTube script draft: copy TikTok Shop videos that sell (v1, 2026-11-12)

Type: use case video (cold Browse viewers). About 880 spoken words, about 5:50.
Running example: Nerdy Nuts. Original: @nerdynuts hands-only "you're not slime" spoon demo, 323,700 views (https://www.tiktok.com/@nerdynuts/video/7622072947846450463). Remake: Avalanche Peanut Butter Treat (79.5K sold), Seedance 2.5 on Sume, run `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat`.

## Packaging (lock before recording; the v2 hook fits A best, B still works because the spoon video opens the bridge)

- A, outcome-led: "Copy the TikTok Shop Videos That Actually Sell (With AI)". Thumbnail: sales table with one row circled, arrow to a phone showing the remake.
- B, scenario-led: "A 10-Second Spoon Video Got 323K Views. I Remade It With AI". Thumbnail: original and remake side by side, text "same video?"

## Gate results

- Hook (v3, Michael's call): opens on the market, not the viewer. This breaks the script skill's "viewer is the subject of line 1" rule on purpose: scene setting with TikTok Shop's size, then the affiliate crowd, then "what if you didn't have to film every one yourself", then the pipeline. The 323K spoon video opens the bridge as the first proof. The hook now runs about 30 seconds read aloud, so trim the stats paragraph if it drags.
- WHY test: pass. Highest-leverage step is ranking by sales instead of views (full paragraph). One-line WHYs on the forbidden-claims list and the opening frame.
- Mirror test: pass. Hook: more affiliates crowding the same products, and you deciding what to film. Outro: as more affiliates crowd in, you're not guessing; the next video that sells shows up at the top of the ranking with your version ready.
- Banned-pattern test: pass. No "if you want", no "today I'm going to show you", no roadmap, no third-person data reveal as line 1, no rote sign-off.
- Verbal-transition test: pass. Every transition is a spoken clause; section markers are HTML comments only. No dashes as sentence punctuation.
- Also checked: no pricing or dollar amounts (cost is a ratio), MCP introduced in the bridge with a description prompt, "videos" never "ads", every number from our runs or the Actor pages.

## Open items before recording

1. **The find step needs a real recording.** The Nerdy Nuts original came from a pasted link, not from `find`, and it sold a seasonal flavor that's no longer listed. Run `npm run wvr -- find --shop <Nerdy Nuts shop link>` (about 0.07 USD) and check that a copyable hands-only demo shows up near the top. If the slime video isn't in the window, either use `--month` for the month it was posted, or pick the top copyable video from the list and use it as the running example.
2. Confirm the Store titles for the two TikTok Shop Actors on screen (`lergassy/tiktok-shop-videos-scraper`, `trakk/tiktok-shop-search-scraper`); the script describes them instead of naming them.
3. Decide what "grab the project" links to: the repo is on GitHub under 0xmerkle, and it's unclear whether it's public.
4. The final render still has one AI tell (the neon sign drifts into letters). The script says so on purpose; keep it unless a new take fixes it.

## Script

<!-- HOOK -->
TikTok Shop is one of the fastest-growing places to sell anything online. In the first half of this year it sold almost 12 billion dollars' worth of products in the US alone, about double the year before. And roughly three quarters of those sales came from affiliates: regular creators posting videos about products they don't make, and earning a commission every time someone buys. That's why every month there are more of them, all posting about the same products.

So what if you could make videos for TikTok Shop without filming every single one yourself? You find the videos that are already selling a product, copy the format, and remake it with AI. Claude Code does exactly that, with Apify pulling the sales data and Seedance making the video, so every video you post starts from a format that's already made sales. Here's how.

<!-- BRIDGE -->
Take this one. Somebody filmed 10 seconds of a spoon lifting peanut butter out of a jar, and it's sitting at 323,000 views. No face, no voice, just a format, and a format is something AI can copy. The whole thing runs from Claude Code in one project folder. If you'd rather pull the sales data straight into your own AI agent, connect Apify MCP server and use the prompt in the description. It's worth seeing each step first, though, because that's what tells you what to ask for. Let's get into it.

[DESCRIPTION: Use the Apify Actor lergassy/tiktok-shop-videos-scraper to list the TikTok Shop videos with the most sales for this shop in the US over the last 30 days, sorted by revenue, excluding AI-generated videos: <TikTok Shop link>. Show the top 15 with creator, estimated sales, views, and whether the video also ran as an ad.]

<!-- FIND -->
Start with the brand you want to promote. We're using Nerdy Nuts, a company that sells peanut butter treats on TikTok Shop. I open Claude Code in the project folder, paste their shop link, and ask it to find the videos selling the most. Behind that prompt, Claude runs an Actor from Apify Store that scrapes TikTok Shop videos. It takes the shop, a country, and a time window, here the US and the last 30 days, and returns every shoppable video ranked by estimated sales, with views and whether it was also boosted as an ad. We drop anything TikTok has flagged as AI-generated, because we want formats real creators proved.

This ranking is the most important step in the whole workflow. Views alone will fool you. Plenty of videos pull huge numbers and sell almost nothing, because people came for the creator, not the product. Sorting by sales means every video you copy has already shown it can get people to tap the orange cart, so everything you spend on AI later goes into a format with proof behind it.

<!-- PICK -->
From that list, pick a format you can copy without the original creator. A voiceover over product shots, a skit, or a hands-only demo all travel well. A video that only works because of one person's face doesn't. The one we're taking is 10 seconds long and hands only: one continuous close-up of a spoon pulling a stretchy scoop out of the jar, and a caption joking that everyone thinks it's slime.

There's a catch. TikTok doesn't tell you which product a video links to, and this one sold a seasonal flavor that's since been pulled. So Claude checks the brand's current listings with a second Actor that reads TikTok Shop products, and we pick a flavor that's still selling: Avalanche, with about 79,500 sold.

<!-- COPY -->
Now the copy itself. One command takes the video link and the product link, and it runs in mock mode first, which doesn't render anything yet.

First it builds a product brief from the listing. Claude reads the title, the variants, and the photos, writes down exactly what's printed on the label, and lists the claims the video must never make. For a peanut butter treat, that means no "healthy," no "high protein," and no "keto," even though people say that about peanut butter all the time. That list is what keeps the remake honest.

Then Apify's TikTok Scraper pulls the original video, and TwelveLabs watches it and listens to it. The breakdown comes back with the hook, every beat with timestamps, the camera, the framing, and the caption style: one continuous chest-height close-up, hands only, no voice. Claude turns that into a new script for Avalanche. Same structure, new words. The caption becomes "POV: people keep calling you slime but you're literally just a lil dessert."

Mock mode prints the exact prompt the video model will get and what the live render will cost, so you can fix anything before you pay for it.

<!-- RENDER -->
Once the script looks right, render it live. The video model runs on Sume, and we're using Seedance 2.5. Before the video, it makes a few stills: a reference photo of the hands, the empty room, and an opening frame with the real Avalanche jar in it. That opening frame does more than it looks like. If the product isn't in the first frame, the model tends to invent its own packaging, and you get a jar that doesn't exist.

Then the whole video comes out as one continuous take, and the caption gets burned in on top. Here it is next to the original. Same idea, same pacing, a new pair of hands, and the Avalanche jar with its real label.

It isn't perfect. Our first take showed the side of a face for two seconds, so we locked the reference to hands only. And keep an eye on the neon sign in the back, because it drifts. Judge a format on a few takes, not one.

<!-- COST -->
Across the whole run, the scraping, the breakdown, and the script came to about 3% of the bill. Nearly everything else was the video model. That small slice is the part that decides where the rest goes.

<!-- BEFORE POSTING -->
Before you post, do two things. Add TikTok's AI-generated content label, and check every claim against the listing. Nothing here posts on its own, so that part stays with you.

<!-- OUTRO -->
So as more affiliates crowd into TikTok Shop, you're not guessing what to film. The next video that starts selling a product you promote shows up at the top of the sales ranking, and your own version of the format is ready before your next post. To run your first search, create an Apify account from the link below, and grab the project from the description.

[DESCRIPTION: project link: <repo URL or setup guide>]

## Facts used (for the editor and fact-check)

- Hook stats (checked 2026-12-08): US TikTok Shop GMV about 11.8B USD in H1 2026, up about 103% year over year (Momentum Works, repeated by several stat roundups, e.g. tokconnect.com/guides/tiktok-shop-statistics). Affiliate creators drove about 74% of US TikTok Shop revenue, Jan 1 to Jul 31 2026 (Kalodata estimate; MediaLabs says 75.8% for top sellers in Sep 2026). "One of the fastest-growing" is a soft claim; no source ranks it against Amazon or Shopify head to head. Put a source card on screen for the 12 billion and the three quarters.
- Original: 323,700 views, 2,396 likes, 9.9 s single continuous close-up, hands only, no voice, POV caption (TwelveLabs breakdown, 2026-11-05).
- Avalanche: about 79.5K sold on the listing; label text and forbidden claims from `config/products/nerdy-nuts-avalanche-peanut-butter-treat.json`.
- Run spend: Apify 0.004, TwelveLabs 0.05, Claude 0.11, Sume 4.82 USD (two takes and stills): data and writing about 3%.
- Actors: `lergassy/tiktok-shop-videos-scraper` (shoppable videos ranked by estimated revenue; its README says the figures are estimates, so the script says "estimated sales"), `clockworks/tiktok-scraper` (the original video by post URL), `trakk/tiktok-shop-search-scraper` (product listings, not videos).
