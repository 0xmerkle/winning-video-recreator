---
name: find-selling-videos
description: Find the TikTok Shop videos that sell the most, ranked by the revenue TikTok Shop attributes to each video, using the Apify MCP server. Search by product, shop, keyword, creator or category. Use when someone asks what's selling for a product or niche on TikTok Shop, wants winning videos to copy, or wants to research TikTok Shop video formats. Nothing is downloaded or remade here; to remake a video, use copy-video-format.
argument-hint: "[TikTok Shop product or shop link, or a keyword]"
---

# Find TikTok Shop videos that sell

Input: a TikTok Shop product link, a shop link, a keyword, a creator or a category.
Output: the top videos ranked by estimated revenue, and your pick of the formats worth copying.

You do every step yourself with the Apify MCP server. There is no code to run.

## Rules

- **Money.** One search costs about 0.10 USD (a 0.025 USD start plus 0.003 USD per video, billed as at least 25 videos per input). Say so before the first search in a session.
- **Organic videos.** Don't call them "ads" in your report, even the ones that also ran as paid promotion.
- **Estimates.** The revenue numbers are TikTok Shop estimates. Treat them as a ranking, not a revenue report.
- **Paid Apify plan.** On the Free plan this Actor only returns data someone else already requested that day, so most searches come back empty. If the results hold only `type: "notice"` rows with `kind: "free-plan"`, tell the user that searching needs a paid Apify plan. Don't retry.

## 1. Check the Apify MCP server

You need its `call-actor` tool. If it isn't available, tell the user to add the server and sign in:

```bash
claude mcp add --transport http apify https://mcp.apify.com
```

## 2. Search

Run `lergassy/tiktok-shop-videos-scraper` with `call-actor`. Put what the user gave you in the matching field. Each field takes a list, so several inputs can go in one run.

```json
{
  "productIds": ["<TikTok Shop product link or ID>"],
  "shopIds": ["<TikTok Shop store link or shop ID>"],
  "keywords": ["energy drink"],
  "creators": ["@name"],
  "categories": ["Beauty & Personal Care"],
  "country": "US",
  "period": "last30Day",
  "sortBy": "revenue",
  "aiVideos": "exclude",
  "maxResultsPerSource": 25
}
```

- Leave out the fields the user didn't give you.
- `aiVideos: "exclude"` drops videos TikTok flags as AI-generated, because the point is formats real creators proved.
- Use another `country` or `period` (`last7Day`, `lastDay`) only if the user asks.
- If the input is rejected, read the Actor's input schema with `fetch-actor-details` and adjust.

Read the results with `get-dataset-items`. Each row has `url`, `creatorUsername`, `title`, `revenue`, `views`, `isAd`, `publishedAt` and `sourceInput`. Skip rows with `type: "notice"`; they're run summaries.

## 3. Pick formats worth copying

Sort by revenue, not views. Plenty of videos get huge views and sell almost nothing, because people came for the creator and not the product.

For the top videos, look at the title and, if it helps, open the video. Recommend the ones whose format works without the original creator:

- Good to copy: a voiceover over product shots, a skit, a hands-only demo, a "doing the math" bit.
- Hard to copy: a video that works because of one person's face, voice or following.

## 4. Report back

Keep it short:

1. A table of the top 15: rank, creator (linked to the video), estimated revenue, views, whether it also ran as paid promotion, and the title.
2. Your two or three picks to copy, and why each one works without the creator.
3. Next step: to remake one, use the copy-video-format skill with the video URL and the product to promote. When you searched by product, say that the product link is the one to pass.

Offer to save the table as `finds/<date>-<search>.md` in the current folder.
