import type { Config } from '../config.js';
import type { Video } from '../types.js';

/** Subset of clockworks/tiktok-scraper output we rely on. */
export interface TikTokItem {
    id?: string;
    text?: string;
    createTimeISO?: string;
    webVideoUrl?: string;
    playCount?: number;
    diggCount?: number;
    commentCount?: number;
    shareCount?: number;
    collectCount?: number;
    isPinned?: boolean;
    isAd?: boolean;
    isSponsored?: boolean;
    isSlideshow?: boolean;
    hasTikTokShopProduct?: boolean;
    mediaUrls?: string[];
    hashtags?: { name?: string }[];
    authorMeta?: { name?: string; fans?: number };
    musicMeta?: { musicName?: string; musicAuthor?: string; musicOriginal?: boolean };
    videoMeta?: {
        duration?: number;
        width?: number;
        height?: number;
        coverUrl?: string;
        downloadAddr?: string;
        subtitleLinks?: { language?: string; downloadLink?: string }[] | null;
        transcriptionLink?: string | null;
    };
}

/** Input for specific TikTok posts (copy mode): same options as a profile scrape, by post URL. */
export function buildTikTokPostInput(urls: string[], config: Config): Record<string, unknown> {
    const { profiles: _p, resultsPerPage: _r, profileScrapeSections: _s, profileSorting: _o, excludePinnedPosts: _e, oldestPostDateUnified: _d, ...rest } = buildTikTokInput('', config);
    return { ...rest, postURLs: urls };
}

export function buildTikTokInput(handle: string, config: Config): Record<string, unknown> {
    const s = config.scrape;
    const input: Record<string, unknown> = {
        profiles: [handle],
        resultsPerPage: s.videosPerAccount,
        profileScrapeSections: ['videos'],
        profileSorting: s.tiktokSorting,
        excludePinnedPosts: s.skipPinned,
        shouldDownloadVideos: s.downloadVideosOnApify,
        shouldDownloadCovers: false,
        downloadSubtitlesOptions: s.transcribe
            ? 'DOWNLOAD_AND_TRANSCRIBE_VIDEOS_WITHOUT_SUBTITLES'
            : s.subtitles
              ? 'DOWNLOAD_SUBTITLES'
              : 'NEVER_DOWNLOAD_SUBTITLES',
    };
    if (s.newerThan) input.oldestPostDateUnified = s.newerThan;
    return input;
}

function preferEnglish<T extends { language: string }>(list: T[]): T[] {
    return [...list].sort((a, b) => Number(b.language.startsWith('en')) - Number(a.language.startsWith('en')));
}

export function normalizeTikTok(item: TikTokItem, fallbackHandle: string): Video | null {
    if (!item.id || item.isSlideshow) return null;
    const handle = item.authorMeta?.name ?? fallbackHandle;
    const subtitles = (item.videoMeta?.subtitleLinks ?? [])
        .filter((s): s is { language: string; downloadLink: string } => Boolean(s?.downloadLink))
        .map((s) => ({ language: s.language ?? 'unknown', url: s.downloadLink }));
    if (item.videoMeta?.transcriptionLink) subtitles.push({ language: 'transcription', url: item.videoMeta.transcriptionLink });
    const music = item.musicMeta?.musicName
        ? `${item.musicMeta.musicName}${item.musicMeta.musicAuthor ? ` - ${item.musicMeta.musicAuthor}` : ''}${item.musicMeta.musicOriginal ? ' (original sound)' : ''}`
        : null;
    return {
        id: `tiktok:${item.id}`,
        platform: 'tiktok',
        nativeId: item.id,
        handle,
        url: item.webVideoUrl ?? `https://www.tiktok.com/@${handle}/video/${item.id}`,
        caption: item.text ?? '',
        hashtags: (item.hashtags ?? []).map((h) => h.name).filter((n): n is string => Boolean(n)),
        postedAt: item.createTimeISO ?? null,
        durationSeconds: item.videoMeta?.duration || null,
        width: item.videoMeta?.width ?? null,
        height: item.videoMeta?.height ?? null,
        views: item.playCount ?? 0,
        likes: item.diggCount ?? 0,
        comments: item.commentCount ?? 0,
        shares: item.shareCount ?? null,
        saves: item.collectCount ?? null,
        followers: item.authorMeta?.fans ?? null,
        videoUrl: item.mediaUrls?.[0] ?? item.videoMeta?.downloadAddr ?? null,
        coverUrl: item.videoMeta?.coverUrl ?? null,
        subtitleUrls: preferEnglish(subtitles),
        transcript: null,
        isPinned: Boolean(item.isPinned),
        isPaid: Boolean(item.isAd || item.isSponsored),
        hasShopProduct: Boolean(item.hasTikTokShopProduct),
        music,
    };
}
