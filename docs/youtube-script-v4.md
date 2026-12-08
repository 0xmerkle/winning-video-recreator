# YouTube script v4: talking points (2026-12-08)

Target: 6 to 8 minutes. Built from Michael's talk-through on 2026-12-08: context and stats → what this video covers (intro diagram) → the result → two diagrams → demo → outro.

**How to use it:** only the lines in quotes are worth saying close to word for word. Everything else is a point to hit in your own words, so there's nothing long to memorize.

Running example: Nerdy Nuts spoon video (about 324,000 views, https://www.tiktok.com/@nerdynuts/video/7622072947846450463) → Avalanche Peanut Butter Treat remake on Seedance (`runs/20261105-155828-nerdy-nuts-avalanche-peanut-butter-treat`).

---

## 1. Hook: why TikTok Shop (0:00–0:40)

On screen: you. Put a source card up for the two numbers.

- "TikTok Shop is one of the fastest-growing places to sell anything online. In the first half of this year, it sold almost 12 billion dollars' worth of products in the US alone."
- "A lot of that runs through affiliates: regular people making videos about other brands' products and earning a commission on every sale. By one estimate, about three quarters of US sales."
- "So there's real money in being a TikTok Shop affiliate. The hard part is making video after video."
- "What if you could make videos for TikTok Shop without filming them yourself?"

## 2. What this video covers (0:40–1:20)

On screen: the intro diagram (`diagrams/1-how-it-works`). Walk it left to right.

- You already know the product you're selling. You pick five to ten TikTok Shop videos for it that you think are worth copying. "You'll have a better sense of what's a good video to copy than any ranking will."
- Claude Code runs through every one: Apify pulls the video and the product listing, and Claude watches it frame by frame and works out its format.
- Seedance remakes each one with AI for your product, so you end up with five to ten variants.
- The opportunity: copy formats that already work, and use AI to make them much faster.
- Where it could go: in a fuller version, you could automate finding winning formats too. For now, and for this video, you pick.
- "By the end of this video, you'll know how TikTok Shop affiliate videos make money, and how to set this up yourself with Apify and Claude Code."

## 3. The result first (1:20–1:50)

On screen: original on the left (record its TikTok page), remake on the right, both playing.

- Original: Nerdy Nuts, nine seconds, a spoon lifting peanut butter out of a jar, about 324,000 views.
- Remake: same idea, same pacing, new hands, the real Avalanche jar. Nobody filmed it.

## 4. Diagram: copy the format, not the content (1:50–2:40)

On screen: `diagrams/2-format-not-content`.

- What gets copied: the hook, the beat order, the pacing, the framing and camera, the text style.
- What never gets copied: the footage, the audio, the person, the original words.
- Copies well: voiceovers over product shots, skits, hands-only demos.
- Hard to copy: videos that work because of who's in them.

## 5. Diagram: what the copy skill does (2:40–4:00)

On screen: `diagrams/3-copy-steps`. Walk it left to right.

1. You give it a video link and a product link.
2. **Product brief.** It writes down the exact label text and the claims the video can't make. For a peanut butter treat: no "healthy", no "high protein", no "keto". That keeps the remake honest.
3. **Watches the original frame by frame**, plus the words. Optional line: "We tried TwelveLabs for this first. Claude reading the frames caught more: the lens, the joke, the cuts."
4. **Writes the remake:** same beats, new words.
5. **Shows you the prompts and the rough cost, and waits for your OK.** Nothing is spent yet.
6. **Sume renders it:** a still of each person, an opening frame with the real product, then one continuous take on Seedance. If the real jar isn't in the first frame, the model invents its own packaging.
7. **You review it** and get `final.mp4`, plus captions to add in TikTok's editor.

## 6. Demo (4:00–7:00)

### 6a. Set up the scenario (4:00–4:30)

On screen: the Avalanche Peanut Butter Treat product page on TikTok Shop, then the Nerdy Nuts spoon video.

- "Now that we've seen the workflow, let's run it. Say I'm a TikTok Shop affiliate, and I've locked in on one product: Nerdy Nuts' Avalanche Peanut Butter Treat."
- This is its TikTok Shop page. Point at the sold count (about 79,500).
- And this is a video from Nerdy Nuts. On the web you can't see the shop link, but in the app it's a TikTok Shop video: you can buy right from it.

### 6b. How I'd pick videos to copy (4:30–5:10)

On screen: you, or a short list of three to five video links in a note.

- First, pick the niche or the products you want to focus on.
- Then make a list of three to five TikTok Shop videos for those products that are clearly working: high views, likes, shares and comments.
- Optional: if you want rough sales numbers too, there are TikTok Shop analytics tools that estimate them, and an Apify Actor on Apify Store that ranks a product's videos by estimated sales.

### 6c. Why remake it for the same product (5:10–5:30)

On screen: you.

- "For this example, I'm remaking it for the same product. That's the safest bet. The video already sells this product, so if I keep everything the same except who's on screen and the exact words, I have the best shot at it working again."
- You can also point the skill at your own product page, but then you're testing a new product and a new video at the same time.

### 6d. Claude Code demo (5:30–6:30)

On screen: Claude Code.

- Ask it to use the copy video skill. Paste the spoon video link and the Avalanche product page.
- Show, quickly, as it runs:
  - The product brief: label text and banned claims.
  - The breakdown from watching the video frame by frame.
  - The remake script: same beats, new words.
  - The cost check, where it stops and waits for your OK.
- Cut to the finished remake next to the original (the Nov 5 render, or a live one if you run it).
- Point out one flaw: the neon sign in the back drifts. "Judge a format on a few takes, not one."

### 6e. How I built the skill (6:30–7:30)

On screen: `diagrams/5-how-i-built-it`. Each column is a question I asked and what the skill does about it. About ten seconds a column.

- "So how did I build this? One question at a time."
- **The idea:** copy formats that already sell on TikTok Shop, and remake them with AI for the same product.
- **How do I pick which video to copy?** You pick three to five yourself: high views, likes, shares and comments mean it's working.
- **How do we know why a video works?** Claude reads every frame plus the transcript: the hook, the beats, the camera, the joke.
- **Which video model?** Seedance 2.5, through Sume's API.
- **How do we keep it from looking AI?** One continuous take, one candid photo per person, and no "cinematic" words in the prompt.
- **How do we get the product right?** The real product photo goes in the first frame, with the exact label text. Otherwise the model makes up its own jar.
- **The yellow box on the right:** "All of that is written into the skill." Point at one or two, then cut to `SKILL.md` and zoom in on the line:
  - The banned words: "These words are why most AI videos look fake, so the skill bans them." (`references/writing-rules.md`, lines 13 and 14)
  - "A spoon demo works for a spread, not for a phone case." (`SKILL.md`, line 62)

## 7. Before you post, and outro (7:30–8:15)

On screen: you, then the setup diagram (`diagrams/4-setup`) as you mention it.

- "Before you post, add TikTok's AI-generated label and check every claim against the listing. Nothing here posts on its own."
- To set it up, you need three things: the Apify MCP server, a Sume key, and the plugin. The commands are in the description.
- "TikTok Shop keeps growing, and so does the number of affiliates. Copying what already sells means your next video starts from proof, not a guess."
- "Links to Apify and the project are below."

---

## Before recording

1. **Pick the list.** Find three to five Avalanche or Nerdy Nuts videos on TikTok that are worth copying, with the spoon video as the first one. (The recorded intro may say five to ten. Either is fine, but say the same number in both places.)
2. **Record the two screens for 6a:** the Avalanche product page and the spoon video in the TikTok app, so the shop link shows.
3. **Test a list run** before recording: paste a few videos at once and check Claude Code makes one remake per video and shows the cost for the whole batch before spending.
4. **Make the project installable** (public repo with a license) before the video goes out.

## Sources for the hook numbers

- US TikTok Shop sales of about $11.8B in H1 2026, up about 103% from the year before (Momentum Works, via [TokConnect](https://tokconnect.com/guides/tiktok-shop-statistics/) and [SmartScout](https://www.smartscout.com/blog/tiktok-shop-statistics-2026)).
- About 74% of US TikTok Shop revenue from affiliate creators, Jan to Jul 2026 (Kalodata estimate, via [Mada](https://wearemada.com/research/tiktok-shop-statistics-2026/)).
