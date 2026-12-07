# YouTube script: copy TikTok Shop videos that already sell

Use case video, walkthrough, about 5.5 minutes (~820 words). Draft 1, 2026-11-05.

**Title (locked 2026-11-05):** Copy TikTok Shop Videos That Already Sell (Claude Code + AI)

Alternative kept for an A/B test: I Remade a Selling TikTok Shop Video With AI in 15 Minutes

**Thumbnail idea:** the original Nerdy Nuts frame on the left, the AI remake on the right, one word between them ("COPIED").

---

<!-- Hook -->
You're about to write your next TikTok Shop video from a blank page, while the videos already selling that product sit one search away, with their sales numbers right next to them. Scrolling your feed won't tell you which of them actually sell, and copying one by hand still means filming, acting, and editing it yourself. A Claude Code skill built on Apify finds the videos that sell, works out why they work, and remakes one with AI for the same product in about 15 minutes. Here's how.

<!-- Bridge: the scene and the stack -->
Quick context if you haven't sold on TikTok Shop. Any video can carry a product, viewers buy through the orange cart without leaving the app, and TikTok tracks how much each video sells. That's the opportunity: the proof of what converts is out in the open. The stack is small. Apify pulls the videos, their sales, and the product listing. TwelveLabs watches the video. Claude writes the remake, and Sume renders it with Seedance. Claude Code runs all of it from one chat, and if you'd rather use your own agent, every Apify step also works through Apify MCP server. The prompt is in the description. Let's get into it.

[DESCRIPTION: Use the Apify Actor lergassy/tiktok-shop-videos-scraper to list the TikTok Shop videos that sold the most in the last 30 days for this product: <TikTok Shop product link>. Leave out AI-generated videos, and show the creator, revenue, views, and video link for each.]

<!-- Walkthrough -->
I'm starting in the project folder with Claude Code open. The skill loads on its own, so all I do is paste the video I want to copy. This one's from Nerdy Nuts, a brand that sells dessert peanut butter. It's nine seconds of a hand scooping a jar, with a caption joking that people think it's slime, and it's at 324,000 views.

[ON SCREEN: the original video, then the pasted URL in Claude Code]

If you don't have a video yet, ask it to find one instead. It runs a TikTok Shop video scraper from Apify Store on your product and ranks every video by how much it sold in the last 30 days.

The first thing the skill does is work out what this video is actually selling. TikTok doesn't say which product a video links to, so Claude reads the label on the jar and searches the brand's shop with Apify. And here it hits a real problem: that flavor looks like a seasonal drop, and it isn't listed anymore. Instead of guessing, it shows me what is listed, with sold counts. Avalanche has sold almost 80,000 jars, so that's the one I pick.

[ON SCREEN: Claude's message with the candidate products and sold counts]

Now it builds the product, and this is the step I'd never skip. Apify reads the Avalanche listing: the title, the variants, and the photos. Claude turns that into a short brief. The video model can only draw what you describe, so the brief spells out the packaging and every word on the front label, and it picks the cleanest photo as the reference. It also writes down what the video can't claim: no health claims, nothing about protein or diet, and a note that it contains milk, egg, peanuts, and soy. Get this step wrong and you end up with a jar nobody recognizes, or a caption you can't post. It's built once, and every later video for this product reuses it.

[ON SCREEN: config/products/nerdy-nuts-avalanche-peanut-butter-treat.json and the packshot]

Next it pulls the original video with TikTok Scraper and hands it to TwelveLabs. The breakdown comes back with what you'd notice after watching it 10 times: one continuous close-up held at chest height, no voice, and a joke that only works because the scoop really does look like slime.

[ON SCREEN: breakdown.md, the hook and shot table]

Claude writes the remake from that breakdown. Same format, new words: "POV: people keep calling you slime but you're literally just a lil dessert." New hands, a new room, and the real Avalanche jar.

[ON SCREEN: script.md]

Before it spends anything on video, it does a mock render. That shows the exact prompt Seedance will get and what the real render will cost, so you catch a bad prompt for free.

[ON SCREEN: the mock render card with the prompt and the estimate]

Then the live render. Sume makes a photo of the hands, an empty room, and an opening frame with the real jar in it, then generates the whole video as one continuous take. That last part matters, because when you stitch separate clips together, the room and the voices change at every cut.

[ON SCREEN: opening-frame.png, then the render log]

Here's the result next to the original. Hands only, the label holds for all 10 seconds, and the scoop stretches the way the original does. It isn't perfect. The neon sign in the background drifted into half a word, and there's no music, because the original track never gets reused. You add a track from TikTok's library when you post, along with TikTok's AI-generated content label. Posting stays manual.

[ON SCREEN: side by side, original and remake]

<!-- Outro -->
So the next TikTok Shop video you make doesn't start from a blank page. It starts from one that's already selling, rebuilt for your product, with the script and the video ready to review. To try it, create an Apify account from the link below, and grab the skill from the repo in the description.

---

## Before recording

- Lock the thumbnail; the title is locked and the hook delivers it.
- The repo isn't published yet (this folder isn't a git repository), so the "grab the skill from the repo" line needs a link first.
- The Nerdy Nuts video is from March, so it won't show up in `find` (last 30 days). If you want `find` on screen, run `npm run wvr -- find --product 1729682771868357424` on recording day and show its table.
- The live render on screen is `runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat` (the hands-only take). The first take, with the face, is in `render/first-take-with-face/` if you want a "what went wrong" moment.
