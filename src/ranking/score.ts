/**
 * Ranking math for "what's winning" among an account set's organic videos. Pure functions, no I/O.
 *
 * Approach (adapted from the reference project's scoring.ts, which log-compressed heavy-tailed
 * signals and capped them before a weighted sum):
 *   1. Compute raw signals per video (counts, ratios, engagement rate, outlier score).
 *   2. Log-compress heavy-tailed counts so one viral video does not flatten everything else.
 *   3. Convert each feature to a 0..1 percentile within a group (all / platform / account), so
 *      TikTok views and IG plays are not compared on the same raw scale.
 *   4. Weighted mean of available features (missing features, e.g. IG shares, drop out and the
 *      remaining weights are renormalized) scaled to 0..100.
 */
import type { Weights } from '../config.js';
import type { RankedVideo, ScoreSignals, Video } from '../types.js';

export function median(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** likes per comment; comments floored at 1 so zero-comment videos do not divide by zero. */
export const likeCommentRatio = (likes: number, comments: number) => likes / Math.max(1, comments);

export const shareCommentRatio = (shares: number | null, comments: number) => (shares === null ? null : shares / Math.max(1, comments));

/**
 * Engagement rate = (likes + comments + shares) / followers when the follower count is known,
 * otherwise / views. The basis is reported so the table can say which one was used.
 */
export function engagementRate(v: Pick<Video, 'likes' | 'comments' | 'shares' | 'followers' | 'views'>): {
    rate: number;
    basis: 'followers' | 'views';
} {
    const interactions = v.likes + v.comments + (v.shares ?? 0);
    if (v.followers && v.followers > 0) return { rate: interactions / v.followers, basis: 'followers' };
    return { rate: interactions / Math.max(1, v.views), basis: 'views' };
}

/** Views relative to the account's median views. 1.0 = typical, 5.0 = 5x the account's usual. */
export const outlierScore = (views: number, accountMedianViews: number) => views / Math.max(1, accountMedianViews);

export const accountKey = (v: Pick<Video, 'platform' | 'handle'>) => `${v.platform}:${v.handle.toLowerCase()}`;

/** `medianPool` (default: `videos`) is the set used for each account's median views. */
export function computeSignals(videos: Video[], medianPool: Video[] = videos): Map<string, ScoreSignals> {
    const viewsByAccount = new Map<string, number[]>();
    for (const v of medianPool) {
        const key = accountKey(v);
        viewsByAccount.set(key, [...(viewsByAccount.get(key) ?? []), v.views]);
    }
    const medians = new Map([...viewsByAccount].map(([k, list]) => [k, median(list)]));
    const out = new Map<string, ScoreSignals>();
    for (const v of videos) {
        const med = medians.get(accountKey(v)) ?? 0;
        const er = engagementRate(v);
        out.set(v.id, {
            views: v.views,
            likes: v.likes,
            comments: v.comments,
            shares: v.shares,
            likeCommentRatio: likeCommentRatio(v.likes, v.comments),
            shareCommentRatio: shareCommentRatio(v.shares, v.comments),
            engagementRate: er.rate,
            engagementBasis: er.basis,
            accountMedianViews: med,
            outlierScore: outlierScore(v.views, med),
        });
    }
    return out;
}

/**
 * Percentile rank in [0, 1] with average ranks for ties. A single value gets 1.
 * nulls are passed through as null.
 */
export function percentileRanks(values: (number | null)[]): (number | null)[] {
    const present = values.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null && Number.isFinite(x.v));
    const out: (number | null)[] = values.map(() => null);
    if (present.length === 0) return out;
    if (present.length === 1) {
        out[(present[0] as { i: number }).i] = 1;
        return out;
    }
    present.sort((a, b) => a.v - b.v);
    let start = 0;
    while (start < present.length) {
        let end = start;
        while (end + 1 < present.length && (present[end + 1] as { v: number }).v === (present[start] as { v: number }).v) end++;
        const avgRank = (start + end) / 2; // 0-based
        for (let k = start; k <= end; k++) out[(present[k] as { i: number }).i] = avgRank / (present.length - 1);
        start = end + 1;
    }
    return out;
}

const log1p10 = (x: number) => Math.log10(1 + Math.max(0, x));

type FeatureName = keyof Weights;

export function featureValues(s: ScoreSignals): Record<FeatureName, number | null> {
    return {
        views: log1p10(s.views),
        likes: log1p10(s.likes),
        comments: log1p10(s.comments),
        shares: s.shares === null ? null : log1p10(s.shares),
        likeCommentRatio: log1p10(s.likeCommentRatio),
        shareCommentRatio: s.shareCommentRatio === null ? null : log1p10(s.shareCommentRatio),
        engagementRate: s.engagementRate,
        outlier: log1p10(s.outlierScore),
    };
}

/** Weighted mean of present components, renormalizing weights over what is present. Returns 0..100. */
export function weightedScore(components: Record<string, number | null>, weights: Weights): number {
    let num = 0;
    let den = 0;
    for (const [name, w] of Object.entries(weights)) {
        const c = components[name];
        if (c === null || c === undefined || w <= 0) continue;
        num += w * c;
        den += w;
    }
    return den === 0 ? 0 : Number(((100 * num) / den).toFixed(2));
}

export interface RankOptions {
    weights: Weights;
    normalizeWithin: 'all' | 'platform' | 'account';
    /** Videos used for per-account median views (e.g. everything scraped, including filtered-out posts). */
    medianPool?: Video[];
}

export function groupKey(v: Video, mode: RankOptions['normalizeWithin']): string {
    if (mode === 'all') return 'all';
    if (mode === 'platform') return v.platform;
    return accountKey(v);
}

export function rankVideos(videos: Video[], opts: RankOptions): RankedVideo[] {
    const signals = computeSignals(videos, opts.medianPool ?? videos);
    const featureNames = Object.keys(opts.weights) as FeatureName[];
    const components = new Map<string, Record<string, number | null>>(videos.map((v) => [v.id, {}]));

    const groups = new Map<string, Video[]>();
    for (const v of videos) {
        const key = groupKey(v, opts.normalizeWithin);
        groups.set(key, [...(groups.get(key) ?? []), v]);
    }
    for (const group of groups.values()) {
        const feats = group.map((v) => featureValues(signals.get(v.id) as ScoreSignals));
        for (const name of featureNames) {
            const pct = percentileRanks(feats.map((f) => f[name]));
            group.forEach((v, i) => {
                (components.get(v.id) as Record<string, number | null>)[name] = pct[i] ?? null;
            });
        }
    }

    return videos
        .map((video) => {
            const comps = components.get(video.id) as Record<string, number | null>;
            return { rank: 0, score: weightedScore(comps, opts.weights), video, signals: signals.get(video.id) as ScoreSignals, components: comps };
        })
        .sort((a, b) => b.score - a.score || b.signals.outlierScore - a.signals.outlierScore)
        .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Caption fingerprint used to spot the same video cross-posted to TikTok and Instagram. */
export function captionKey(caption: string): string {
    return caption
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[‘’]/g, "'")
        .replace(/#\S+|@\S+/g, '')
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 40);
}

/**
 * Top-N selection that skips cross-posts of an already selected video (same account name and caption
 * fingerprint on another platform), so the N recreations are N different videos.
 */
export function selectDistinct(ranked: RankedVideo[], topN: number): RankedVideo[] {
    const seen = new Set<string>();
    const out: RankedVideo[] = [];
    for (const r of ranked) {
        const key = captionKey(r.video.caption);
        const id = `${r.video.handle.toLowerCase()}|${key}`;
        if (key.length >= 8 && seen.has(id)) continue;
        seen.add(id);
        out.push(r);
        if (out.length === topN) break;
    }
    return out;
}
