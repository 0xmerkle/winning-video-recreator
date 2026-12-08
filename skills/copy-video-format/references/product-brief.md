# Building the product brief

The brief is `remakes/products/<slug>/product.json` plus the product photos in the same folder. Build it once per product and reuse it.

The slug is the brand and product name in lowercase with dashes, six words at most, for example `nerdy-nuts-avalanche-peanut-butter-treat`.

## The same product the video sells (a TikTok Shop listing)

1. Run `trakk/tiktok-shop-search-scraper` with `call-actor`:
   ```json
   { "scrapeType": "product", "productUrls": ["<TikTok Shop link, or the product ID as a string>"], "region": "US", "maxItems": 1, "includeReviews": false, "htmlReport": false }
   ```
   It costs about 0.005 USD. The product ID is the 15 to 22 digit number at the end of a `shop.tiktok.com/.../pdp/...` link. The old `"mode": "product_details"` input no longer works: since December 2026 it falls through to the homepage feed and returns an unrelated product without an error. Always check that the row's `productId` matches the link before using it. If it doesn't, read the input schema with `fetch-actor-details` and adjust.
2. Read the row with `get-dataset-items`. Use `title`, `sellerName`, `currentPrice`, `soldCount`, `inStockVariantNames`, `properties` (sometimes flattened as `properties.<name>`) and `fullImageUrls`.
3. If no row comes back, the product is delisted or region-locked. Search the seller's current products (same Actor, `"scrapeType": "search"` with the brand name in `keywords` and the seller in `sellers`) and let the user pick one with its sold count.
4. Use "tap the orange cart" in the call to action.

## The user's own product

1. **Read the product page** with the Apify MCP server:
   - First the web fetch tool (`apify--web-fetch`, or `call-actor` with `apify/web-fetch`) with `formats: ["markdown", "links"]`. It renders JavaScript and gets around most blocking, for about 0.0015 USD.
   - If the page comes back blocked or empty, or without the product name or photos, run `apify/e-commerce-scraping-tool` with `call-actor`: `{ "detailsUrls": ["<page URL>"], "maxProductResults": 1 }`. It returns the name, brand, description, price and image URLs, for about 0.01 USD.
   - If both fail, or the user has no page, ask for two or three product photos and a sentence about the product.
2. Use "link in bio" style wording in the call to action, unless the product has a TikTok Shop listing.

## Save the photos

Download up to three product photos into the product folder and convert each to JPEG:

```bash
mkdir -p remakes/products/<slug>
curl -sSL -o remakes/products/<slug>/photo-1.src "<image URL>"
ffmpeg -loglevel error -y -i remakes/products/<slug>/photo-1.src -vf "scale='min(1600,iw)':-2" -q:v 3 remakes/products/<slug>/photo-1.jpg
```

Look at every photo. The packshot is the one that shows the whole product most plainly with its front label readable. The video model copies it, so it goes first in `images`.

## Write product.json

```json
{
  "name": "Brand + product, as a shopper says it",
  "type": "physical",
  "description": "Two to four sentences: what it is, size or variant, what's in it. The last sentence describes only the packaging as the packshot shows it: container, lid, colors, label artwork, logo.",
  "keyBenefits": ["Only what the listing, the page or the user states"],
  "audience": "Who buys it",
  "niche": "Its category",
  "images": ["remakes/products/<slug>/photo-1.jpg"],
  "links": ["<listing or page URL>"],
  "cta": "Tap the orange cart to grab one",
  "forbiddenClaims": ["Claims the script must never make"],
  "labelText": ["Front label text, top to bottom, spelled exactly"]
}
```

- `labelText` has only the lines you can read in the packshot. Skip tiny print and nutrition text. The video prompts quote it, because video models garble any label they have to guess.
- `forbiddenClaims` always blocks health, medical, diet, weight and results claims for food, drinks, supplements and beauty products, even when the label prints them, plus anything the source doesn't say. Also block prices, discounts, awards and reviews that aren't in the source.
- Never invent benefits, stats, prices, reviews or results.

Show the user the name, the description and the label lines before going on.
