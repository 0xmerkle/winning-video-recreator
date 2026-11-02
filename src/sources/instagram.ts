import type { Config } from '../config.js';
import type { Video } from '../types.js';

/** Subset of apify/instagram-reel-scraper output we rely on. */
export interface InstagramReelItem {
    id?: string;
    shortCode?: string;
    type?: string;
    productType?: string;
    caption?: string;
    url?: string;
    timestamp?: string;
    ownerUsername?: string;
    videoPlayCount?: number | null;
    videoViewCount?: number | null;
    likesCount?: number;
    commentsCount?: number;
    sharesCount?: number;
    videoDuration?: number;
    dimensionsWidth?: number;
    dimensionsHeight?: number;
    videoUrl?: string;
    displayUrl?: string;
    hashtags?: string[];
    isPinned?: boolean;
    paidPartnership?: boolean;
    musicInfo?: { artist_name?: string; song_name?: string; uses_original_audio?: boolean };
    /** Present when the transcript add-on is on. Field name is not documented in the schema, so we accept a few. */
    transcript?: string;
    transcription?: string;
    downloadedVideo?: string;
    error?: string;
}

/** Input for specific reels (copy mode): the reel scraper takes reel URLs in `username`. */
export function buildInstagramReelUrlInput(urls: string[], config: Config): Record<string, unknown> {
    const { onlyPostsNewerThan: _n, skipPinnedPosts: _p, ...rest } = buildInstagramInput('', config);
    return { ...rest, username: urls, resultsLimit: 1 };
}

export function buildInstagramInput(handle: string, config: Config): Record<string, unknown> {
    const s = config.scrape;
    const input: Record<string, unknown> = {
        username: [handle],
        resultsLimit: s.videosPerAccount,
        skipPinnedPosts: s.skipPinned,
        includeSharesCount: s.instagramShares,
        includeTranscript: s.transcribe,
        includeDownloadedVideo: false,
    };
    if (s.newerThan) input.onlyPostsNewerThan = s.newerThan;
    return input;
}

export function normalizeInstagram(item: InstagramReelItem, fallbackHandle: string, followers: number | null = null): Video | null {
    if (item.error || !item.id || (item.type && item.type !== 'Video')) return null;
    const handle = item.ownerUsername ?? fallbackHandle;
    const music = item.musicInfo?.song_name
        ? `${item.musicInfo.song_name}${item.musicInfo.artist_name ? ` - ${item.musicInfo.artist_name}` : ''}${item.musicInfo.uses_original_audio ? ' (original audio)' : ''}`
        : null;
    return {
        id: `instagram:${item.id}`,
        platform: 'instagram',
        nativeId: item.id,
        handle,
        url: item.url ?? (item.shortCode ? `https://www.instagram.com/reel/${item.shortCode}/` : ''),
        caption: item.caption ?? '',
        hashtags: item.hashtags ?? [],
        postedAt: item.timestamp ?? null,
        durationSeconds: item.videoDuration ?? null,
        width: item.dimensionsWidth ?? null,
        height: item.dimensionsHeight ?? null,
        // IG reels report plays in videoPlayCount; videoViewCount is the older (often null) field.
        views: item.videoPlayCount ?? item.videoViewCount ?? 0,
        likes: Math.max(0, item.likesCount ?? 0),
        comments: item.commentsCount ?? 0,
        shares: typeof item.sharesCount === 'number' ? item.sharesCount : null,
        saves: null,
        followers,
        videoUrl: item.downloadedVideo ?? item.videoUrl ?? null,
        coverUrl: item.displayUrl ?? null,
        subtitleUrls: [],
        transcript: item.transcript ?? item.transcription ?? null,
        isPinned: Boolean(item.isPinned),
        isPaid: Boolean(item.paidPartnership),
        hasShopProduct: false,
        music,
    };
}
