import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { z } from 'zod';

export const AccountSchema = z.object({
    platform: z.enum(['tiktok', 'instagram']),
    handle: z.string().min(1).transform((h) => h.replace(/^@/, '').trim()),
    note: z.string().optional(),
});

/** A video picked by URL. A bare string is shorthand for `{ url }`. */
export const LinkSchema = z
    .union([z.string().min(1), z.object({ url: z.string().min(1), note: z.string().default('') })])
    .transform((l) => (typeof l === 'string' ? { url: l.trim(), note: '' } : { url: l.url.trim(), note: l.note }));

/**
 * A clip of the real app (or product) that shots can use instead of generated footage. AI models can't
 * draw a believable app UI, so for apps every "screen" shot should come from one of these.
 */
export const ScreenRecordingSchema = z.object({
    /** Short id the script writer refers to, e.g. "log-set". */
    id: z.string().min(1).regex(/^[a-z0-9-]+$/, 'lowercase letters, digits and dashes'),
    /** Local path to an MP4/MOV you recorded. Never a downloaded creator video. */
    path: z.string().min(1),
    /** What happens on screen, so the writer can pick the right clip for a beat. */
    description: z.string().min(1),
    /** Where the usable part starts in the file, in seconds. */
    startSeconds: z.number().min(0).default(0),
});

export const ScreenshotSchema = z.object({
    /** Short id the slide planner refers to, e.g. "log-sets". */
    id: z.string().min(1).regex(/^[a-z0-9-]+$/, 'lowercase letters, digits and dashes'),
    /** A screenshot of the product you took (PNG/JPEG). Never a downloaded image. */
    path: z.string().min(1),
    description: z.string().min(1),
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
    /** Real clips of the product (app screen recordings). Shots that show the app use these instead of generated video. */
    screenRecordings: z.array(ScreenRecordingSchema).default([]),
    /** Real screenshots of the product (app screens). Slideshow slides that show the app use these. */
    screenshots: z.array(ScreenshotSchema).default([]),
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

const RenderModeSchema = z.enum(['mock', 'draft', 'final']);

export const ConfigSchema = z.object({
    name: z.string().default('run'),
    /** "slides" runs make photo slideshows from a topic, so they need no accounts or links. */
    kind: z.enum(['videos', 'slides']).default('videos'),
    /** Accounts to scrape and rank. */
    accounts: z.array(AccountSchema).default([]),
    /** Videos picked by hand. They skip the ranking filters, the outlier floor and topN, and are always recreated (unless already done for this product). */
    links: z.array(LinkSchema).default([]),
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
            /** Where picked links are fetched from. scrapecreators needs SCRAPECREATORS_API_KEY and handles links only (no accounts). */
            source: z.enum(['apify', 'scrapecreators']).default('apify'),
            /** Path to a normalized fixtures JSON. When set, scrape reads it instead of calling Apify. */
            fixtures: z.string().optional(),
            tiktokActor: z.string().default('clockworks/tiktok-scraper'),
            instagramActor: z.string().default('apify/instagram-reel-scraper'),
            /** Used for picked Instagram links: the reel scraper only takes profiles. */
            instagramPostActor: z.string().default('apify/instagram-scraper'),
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
            /** Higgsfield model family. See src/render/models.ts. */
            /** Who renders: Higgsfield, or Sume's Video Router (https://docs.sume.com). */
            provider: z.enum(['higgsfield', 'sume']).default('higgsfield'),
            /** Model family. See src/render/models.ts. seedance-2-mini is Sume only, kling-3.0-std is Higgsfield only. */
            model: z.enum(['wan-3.0', 'seedance-2.5', 'seedance-2-mini', 'kling-3.0-std']).default('wan-3.0'),
            /** Sume image model for the presenter still (its outputs are public URLs, so they can be video references). */
            sumeImageModel: z.string().default('nano-banana-2.1'),
            draftResolution: z.enum(['480p', '720p']).default('480p'),
            finalResolution: z.enum(['720p', '1080p']).default('1080p'),
            aspectRatio: z.literal('9:16').default('9:16'),
            /** Model-native audio. Voiceover lines are written into the prompt as dialogue. */
            generateAudio: z.boolean().default(true),
            /** Generate one AI presenter still first and reuse it as a reference for every presenter shot. */
            presenterReference: z.boolean().default(true),
            presenterImageModel: z.string().default('higgsfield-ai/soul/standard'),
            concurrency: z.number().int().min(1).max(8).default(2),
            pollIntervalMs: z.number().int().min(1000).default(5000),
            timeoutMs: z.number().int().min(60_000).default(15 * 60_000),
            burnText: z.boolean().default(true),
            /** Where burned-in text sits. auto follows the original's text style; top keeps it above faces. */
            overlayPosition: z.enum(['auto', 'top', 'middle', 'bottom']).default('auto'),
            voiceover: z.enum(['model-audio', 'none']).default('model-audio'),
        })
        .prefault({}),
    slides: z
        .object({
            /** Sume Image Router model for slide backgrounds (same catalog id as render.sumeImageModel). */
            imageModel: z.string().default('nano-banana-2.1'),
            /** auto lets the planner choose per post; outline = white with a black outline; box = black on white boxes. */
            textStyle: z.enum(['auto', 'outline', 'box', 'plain', 'dark']).default('auto'),
            font: z.enum(['poppins', 'tiktok-sans']).default('poppins'),
            fontsDir: z.string().default('assets/fonts'),
            /** Light phone-camera finish on generated photos (grain, slight softness, JPEG), so they look less AI-clean. */
            phoneLook: z.boolean().default(true),
            /**
             * The recurring character for character-mode slideshows. Every character slide is generated from referenceUrl
             * (a public HTTPS image of the approved design), so the mascot stays on-model. referencePath is the local copy.
             */
            mascot: z
                .object({
                    description: z.string().min(1),
                    style: z.string().min(1),
                    background: z.string().default('a plain, flat, very light grey background'),
                    referenceUrl: z.string().url(),
                    referencePath: z.string().min(1),
                })
                .optional(),
            minSlides: z.number().int().min(2).default(5),
            maxSlides: z.number().int().min(2).max(10).default(7),
            /** Spending cap for one slideshow's backgrounds. */
            maxUsdPerSet: z.number().positive().default(1.5),
            /** Pinterest pins per search shown to Claude when it picks mood references. */
            pinsPerQuery: z.number().int().min(1).max(15).default(6),
            chromePath: z.string().default('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
            /** TikTok's UI covers these edges of a 9:16 photo post (fractions of the frame); text stays inside. */
            safeArea: z
                .object({ top: z.number().default(0.09), bottom: z.number().default(0.2), left: z.number().default(0.06), right: z.number().default(0.14) })
                .prefault({}),
        })
        .prefault({}),
    budget: z
        .object({
            maxUsdPerRun: z.number().positive().default(15),
            maxUsdPerVideo: z.number().positive().default(6),
            /** Fallback USD per generated second when the /estimate endpoint is unavailable. */
            usdPerSecond: z
                .record(z.string(), z.number().positive())
                .default({ 'wan-3.0:480p': 0.05, 'wan-3.0:720p': 0.1, 'wan-3.0:1080p': 0.2, 'seedance-2.5:480p': 0.07, 'seedance-2.5:720p': 0.144, 'seedance-2.5:1080p': 0.25, 'kling-3.0-std:720p': 0.042, 'kling-3.0-std:1080p': 0.042, 'kling-3.0-std:480p': 0.042, 'seedance-2-mini:480p': 0.04, 'seedance-2-mini:720p': 0.08 }),
            usdPerImage: z.number().positive().default(0.1),
        })
        .prefault({}),
})
    .refine((c) => c.kind === 'slides' || c.accounts.length > 0 || c.links.length > 0, { message: 'needs at least one account or link', path: ['accounts'] })
    .refine((c) => !(c.render.provider === 'sume' && c.render.model === 'kling-3.0-std') && !(c.render.provider === 'higgsfield' && c.render.model === 'seedance-2-mini'), { message: 'this model is not available on the chosen render.provider', path: ['render', 'model'] })
    .refine((c) => new Set(c.product.screenRecordings.map((r) => r.id)).size === c.product.screenRecordings.length, { message: 'screen recording ids must be unique', path: ['product', 'screenRecordings'] })
    .refine((c) => new Set(c.product.screenshots.map((r) => r.id)).size === c.product.screenshots.length, { message: 'screenshot ids must be unique', path: ['product', 'screenshots'] });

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
