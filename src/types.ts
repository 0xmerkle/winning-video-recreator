export type Platform = 'tiktok' | 'instagram';

/** One short-form video, normalized across TikTok and Instagram Reels. */
export interface Video {
    /** Stable id: `<platform>:<native id>`. */
    id: string;
    platform: Platform;
    nativeId: string;
    /** Account handle without the @. */
    handle: string;
    url: string;
    caption: string;
    hashtags: string[];
    postedAt: string | null;
    durationSeconds: number | null;
    width: number | null;
    height: number | null;

    views: number;
    likes: number;
    comments: number;
    /** null when the source does not expose shares (IG unless the paid add-on is on). */
    shares: number | null;
    /** TikTok "collect"/save count when available. */
    saves: number | null;
    /** Account follower count when the source exposes it (TikTok yes, IG reels no). */
    followers: number | null;

    /** URL the download stage fetches. Apify key-value store record when the scraper downloaded it, else the CDN URL. */
    videoUrl: string | null;
    coverUrl: string | null;
    /** Subtitle (VTT) download links, best language first. */
    subtitleUrls: { language: string; url: string }[];
    /** Transcript text when the scraper provided one inline. */
    transcript: string | null;

    isPinned: boolean;
    /** Platform marks the post as paid or boosted (TikTok isAd/isSponsored, IG paidPartnership). */
    isPaid: boolean;
    hasShopProduct: boolean;
    music: string | null;
    /** Set when the user picked this video by link: it skips the ranking filters and is always selected. */
    pick?: { link: string; note: string };
}

export interface ScoreSignals {
    views: number;
    likes: number;
    comments: number;
    shares: number | null;
    likeCommentRatio: number;
    shareCommentRatio: number | null;
    engagementRate: number;
    engagementBasis: 'followers' | 'views';
    accountMedianViews: number;
    outlierScore: number;
}

export interface RankedVideo {
    rank: number;
    score: number;
    video: Video;
    signals: ScoreSignals;
    /** Per-feature 0..1 percentile used in the weighted score. */
    components: Record<string, number | null>;
}

export interface CostEntry {
    at: string;
    service: 'apify' | 'openrouter' | 'twelvelabs' | 'higgsfield' | 'sume' | 'scrapecreators';
    item: string;
    usd: number;
    estimated: boolean;
}
