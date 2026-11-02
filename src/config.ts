import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { z } from 'zod';

export const AccountSchema = z.object({
    platform: z.enum(['tiktok', 'instagram']),
    handle: z.string().min(1).transform((h) => h.replace(/^@/, '').trim()),
    note: z.string().optional(),
});

export const ProductSchema = z.object({
    name: z.string().min(1),
    type: z.enum(['app', 'physical', 'service']).default('physical'),
    description: z.string().min(1),
    keyBenefits: z.array(z.string()).default([]),
    audience: z.string().default(''),
    niche: z.string().default(''),
    /** Public HTTPS URLs or local paths to product images (packshots, app screenshots). Used as Higgsfield references. */
    images: z.array(z.string()).default([]),
    links: z.array(z.string()).default([]),
    brandVoice: z.string().default('casual, direct, native to TikTok'),
    cta: z.string().default(''),
    /** Things the script must never claim (regulatory, legal). */
    forbiddenClaims: z.array(z.string()).default([]),
});

export const WeightsSchema = z.object({
    views: z.number().min(0).default(1),
    likes: z.number().min(0).default(1),
    comments: z.number().min(0).default(0.5),
    shares: z.number().min(0).default(1.5),
    likeCommentRatio: z.number().min(0).default(0.25),
    shareCommentRatio: z.number().min(0).default(0.75),
    engagementRate: z.number().min(0).default(1.5),
    outlier: z.number().min(0).default(2.5),
});

/** mock: free dry run with placeholder cards. live: one real render with the configured model and resolution. */
const RenderModeSchema = z.preprocess((v) => (v === 'draft' || v === 'final' ? 'live' : v), z.enum(['mock', 'live']));

export const ConfigSchema = z.object({
    name: z.string().default('run'),
    /** Accounts to scrape and rank. Not needed in copy mode (scrape.urls). */
    accounts: z.array(AccountSchema).default([]),
    scrape: z
        .object({
            videosPerAccount: z.number().int().min(1).max(200).default(30),
            tiktokSorting: z.enum(['latest', 'popular', 'oldest']).default('latest'),
            /** TikTok: ask the Actor to store the MP4 in Apify (small add-on fee). Download links from TikTok's CDN usually 403 otherwise. */
            downloadVideosOnApify: z.boolean().default(true),
            /** TikTok: fetch platform subtitles (free when they exist). */
            subtitles: z.boolean().default(true),
            /** Paid add-on: speech-to-text when subtitles are missing (TikTok) / transcript (IG). */
            transcribe: z.boolean().default(false),
            /** IG: paid add-on that adds share counts. */
            instagramShares: z.boolean().default(false),
            /** IG: the reel scraper has no follower count, so look it up with the profile scraper (one cheap extra run). */
            instagramFollowers: z.boolean().default(true),
            instagramProfileActor: z.string().default('apify/instagram-profile-scraper'),
            newerThan: z.string().optional(),
            skipPinned: z.boolean().default(true),
            /** Drop posts the platform marks as paid/boosted, to keep the set organic. */
            skipPaid: z.boolean().default(false),
            /** Hard cap in USD per Actor run (pay-per-event). */
            maxChargeUsdPerRun: z.number().positive().default(1),
            /**
             * Copy mode: specific TikTok or Instagram post URLs to recreate. When set, the accounts are not scraped, and
             * rank selects exactly these posts, skipping the outlier floor and the recreated ledger.
             */
            urls: z.array(z.string().url()).default([]),
            /** Path to a normalized fixtures JSON. When set, scrape reads it instead of calling Apify. */
            fixtures: z.string().optional(),
            tiktokActor: z.string().default('clockworks/tiktok-scraper'),
            instagramActor: z.string().default('apify/instagram-reel-scraper'),
        })
        .prefault({}),
    product: ProductSchema,
    ranking: z
        .object({
            weights: WeightsSchema.prefault({}),
            /** Percentiles are computed within this group before weighting. */
            normalizeWithin: z.enum(['all', 'platform', 'account']).default('platform'),
            minViews: z.number().min(0).default(0),
            /** Only select videos with at least this many times the account's median views (0 = no floor). */
            minOutlier: z.number().min(0).default(0),
            /** Skip videos already recreated for this product in an earlier run (state/recreated.json). */
            skipRecreated: z.boolean().default(true),
            maxAgeDays: z.number().positive().optional(),
            minDurationSeconds: z.number().min(0).default(3),
            maxDurationSeconds: z.number().positive().default(90),
        })
        .prefault({}),
    topN: z.number().int().min(1).max(20).default(2),
    analyzer: z.enum(['auto', 'claude-frames', 'twelvelabs', 'stub']).default('auto'),
    claude: z
        .object({
            /** OpenRouter model id. */
            model: z.string().default('anthropic/claude-opus-5.5'),
            effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('high'),
            maxFrames: z.number().int().min(4).max(80).default(36),
            frameWidth: z.number().int().min(256).max(1024).default(512),
        })
        .prefault({}),
    twelvelabs: z
        .object({
            model: z.enum(['pegasus1.6', 'pegasus1.5']).default('pegasus1.6'),
        })
        .prefault({}),
    recreate: z
        .object({
            writer: z.enum(['auto', 'claude', 'stub']).default('auto'),
            maxShots: z.number().int().min(1).max(15).default(8),
        })
        .prefault({}),
    render: z
        .object({
            mode: RenderModeSchema.default('mock'),
            /** Who runs the video model. Sume bills provider prices with 0% markup (Seedance 2.5 is about half Higgsfield's API price). */
            provider: z.enum(['sume', 'higgsfield']).default('sume'),
            /** Video model. kling-3.0-std is Higgsfield-only. See src/render/models.ts. */
            model: z.enum(['wan-3.0', 'seedance-2.5', 'kling-3.0-std']).default('wan-3.0'),
            resolution: z.enum(['480p', '720p', '1080p']).default('720p'),
            /**
             * single (default): the whole video as one continuous generation, prompted as a timed script, so each
             * person keeps one voice and there are no seams. Videos longer than the model's limit become as few
             * segments as possible, each starting from the previous one's last frame. shots: one generation per
             * shot (storyboarded), for genuinely fast-cut formats.
             */
            strategy: z.enum(['single', 'shots']).default('single'),
            /**
             * Storyboard (Sume only): make a still of the empty set and a composed first frame per shot (set + the
             * people in frame + the real product photo), then animate each frame with image-to-video and a short
             * timed motion prompt. Much more control over composition, faces and packaging than text plus references.
             */
            storyboard: z.boolean().default(true),
            /** Image model that composes the keyframes from several input photos. */
            keyframeModel: z.string().default('nano-banana-2.1'),
            aspectRatio: z.literal('9:16').default('9:16'),
            /** Model-native audio. Voiceover lines are written into the prompt as dialogue. */
            generateAudio: z.boolean().default(true),
            /** Generate one AI presenter still first and reuse it as a reference for every presenter shot. */
            presenterReference: z.boolean().default(true),
            /** Image model for the cast reference stills. Default: seedream-5-lite on Sume, higgsfield-ai/soul/standard on Higgsfield. */
            presenterImageModel: z.string().optional(),
            concurrency: z.number().int().min(1).max(8).default(2),
            pollIntervalMs: z.number().int().min(1000).default(5000),
            timeoutMs: z.number().int().min(60_000).default(15 * 60_000),
            burnText: z.boolean().default(true),
            voiceover: z.enum(['model-audio', 'none']).default('model-audio'),
        })
        .prefault({}),
    budget: z
        .object({
            maxUsdPerRun: z.number().positive().default(15),
            maxUsdPerVideo: z.number().positive().default(6),
            /**
             * USD per generated second, keyed "<provider>:<model>:<resolution>". Sume has no estimate endpoint, so this
             * is its price; Higgsfield's /estimate wins when it answers. Sources (2026-10-28): sume.com/pricing and
             * sume.com/compare (Seedance 2.5 on Higgsfield's API list is about twice Sume's), Higgsfield /estimate for Wan.
             */
            usdPerSecond: z.record(z.string(), z.number().positive()).default({
                'sume:wan-3.0:480p': 0.05, 'sume:wan-3.0:720p': 0.1, 'sume:wan-3.0:1080p': 0.2,
                'sume:seedance-2.5:480p': 0.1028, 'sume:seedance-2.5:720p': 0.2312, 'sume:seedance-2.5:1080p': 0.5686,
                'higgsfield:wan-3.0:480p': 0.05, 'higgsfield:wan-3.0:720p': 0.1, 'higgsfield:wan-3.0:1080p': 0.2,
                'higgsfield:seedance-2.5:480p': 0.2056, 'higgsfield:seedance-2.5:720p': 0.4622, 'higgsfield:seedance-2.5:1080p': 1.1372,
                'higgsfield:kling-3.0-std:720p': 0.042,
            }),
            /** Per reference still. Seedream 5.0 Lite on Sume is $0.0339; Higgsfield Soul is a rough guess. */
            usdPerImage: z.number().positive().default(0.04),
        })
        .prefault({}),
}).superRefine((c, issue) => {
    if (!c.accounts.length && !c.scrape.urls.length && !c.scrape.fixtures) {
        issue.addIssue({ code: 'custom', path: ['accounts'], message: 'Add at least one account, or give video URLs to copy (wvr copy <url>)' });
    }
});

/** A list of configs (each: tracked accounts + the product to recreate for) run together under one spending cap. */
export const WatchlistSchema = z.object({
    /** Hard cap in USD for everything one `watch` run spends, across all configs and services. */
    maxUsdTotal: z.number().positive(),
    configs: z.array(z.string().min(1)).min(1),
});
export type Watchlist = z.infer<typeof WatchlistSchema>;

export type Config = z.infer<typeof ConfigSchema>;
export type ConfigInput = z.input<typeof ConfigSchema>;
export type Product = z.infer<typeof ProductSchema>;
export type Weights = z.infer<typeof WeightsSchema>;
export type RenderMode = z.infer<typeof RenderModeSchema>;

export function parseConfig(raw: unknown): Config {
    const result = ConfigSchema.safeParse(raw);
    if (!result.success) {
        const issues = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
        throw new Error(`Invalid config:\n${issues}`);
    }
    return result.data;
}

export async function loadConfig(path: string): Promise<Config> {
    const text = await readFile(resolve(path), 'utf8');
    return parseConfig(JSON.parse(text));
}
