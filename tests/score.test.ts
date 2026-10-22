import { describe, expect, it } from 'vitest';

import { WeightsSchema } from '../src/config.js';
import {
    captionKey,
    computeSignals,
    engagementRate,
    likeCommentRatio,
    median,
    outlierScore,
    percentileRanks,
    rankVideos,
    selectDistinct,
    shareCommentRatio,
    weightedScore,
} from '../src/ranking/score.js';
import type { Video } from '../src/types.js';

function video(over: Partial<Video> & { id: string }): Video {
    return {
        platform: 'tiktok',
        nativeId: over.id,
        handle: 'acct',
        url: `https://example.com/${over.id}`,
        caption: `caption ${over.id}`,
        hashtags: [],
        postedAt: null,
        durationSeconds: 15,
        width: 1080,
        height: 1920,
        views: 1000,
        likes: 100,
        comments: 10,
        shares: 5,
        saves: null,
        followers: 10_000,
        videoUrl: 'https://example.com/v.mp4',
        coverUrl: null,
        subtitleUrls: [],
        transcript: null,
        isPinned: false,
        isPaid: false,
        hasShopProduct: false,
        music: null,
        ...over,
    };
}

const weights = WeightsSchema.parse({});

describe('basic ratios', () => {
    it('median handles odd, even and empty', () => {
        expect(median([5, 1, 3])).toBe(3);
        expect(median([4, 1, 3, 2])).toBe(2.5);
        expect(median([])).toBe(0);
    });

    it('like:comment and share:comment floor comments at 1', () => {
        expect(likeCommentRatio(500, 50)).toBe(10);
        expect(likeCommentRatio(500, 0)).toBe(500);
        expect(shareCommentRatio(30, 10)).toBe(3);
        expect(shareCommentRatio(30, 0)).toBe(30);
        expect(shareCommentRatio(null, 10)).toBeNull();
    });

    it('engagement rate uses followers when known, otherwise views', () => {
        expect(engagementRate({ likes: 90, comments: 5, shares: 5, followers: 1000, views: 50_000 })).toEqual({ rate: 0.1, basis: 'followers' });
        expect(engagementRate({ likes: 90, comments: 5, shares: null, followers: null, views: 1000 })).toEqual({ rate: 0.095, basis: 'views' });
        expect(engagementRate({ likes: 1, comments: 0, shares: 0, followers: 0, views: 0 })).toEqual({ rate: 1, basis: 'views' });
    });

    it('outlier score is views over the account median', () => {
        expect(outlierScore(50_000, 10_000)).toBe(5);
        expect(outlierScore(100, 0)).toBe(100);
    });
});

describe('computeSignals', () => {
    it('computes medians per account, not globally', () => {
        const vids = [
            video({ id: 'a1', handle: 'a', views: 100 }),
            video({ id: 'a2', handle: 'a', views: 300 }),
            video({ id: 'a3', handle: 'a', views: 200 }),
            video({ id: 'b1', handle: 'b', views: 10_000 }),
            video({ id: 'b2', handle: 'b', views: 30_000 }),
        ];
        const s = computeSignals(vids);
        expect(s.get('a2')?.accountMedianViews).toBe(200);
        expect(s.get('a2')?.outlierScore).toBe(1.5);
        expect(s.get('b2')?.accountMedianViews).toBe(20_000);
        expect(s.get('b2')?.outlierScore).toBe(1.5);
    });

    it('treats the same handle on two platforms as two accounts', () => {
        const vids = [video({ id: 't', platform: 'tiktok', handle: 'x', views: 1000 }), video({ id: 'i', platform: 'instagram', handle: 'x', views: 10 })];
        const s = computeSignals(vids);
        expect(s.get('t')?.outlierScore).toBe(1);
        expect(s.get('i')?.outlierScore).toBe(1);
    });

    it('can take medians from a wider pool (e.g. including filtered videos)', () => {
        const kept = [video({ id: 'k', views: 1000 })];
        const pool = [...kept, video({ id: 'p1', views: 100 }), video({ id: 'p2', views: 100 })];
        expect(computeSignals(kept, pool).get('k')?.outlierScore).toBe(10);
    });
});

describe('percentileRanks', () => {
    it('maps min to 0 and max to 1 with average ranks for ties', () => {
        expect(percentileRanks([10, 30, 20])).toEqual([0, 1, 0.5]);
        expect(percentileRanks([5, 5, 10])).toEqual([0.25, 0.25, 1]);
    });
    it('passes nulls through and gives a lone value 1', () => {
        expect(percentileRanks([null, 7, null])).toEqual([null, 1, null]);
        expect(percentileRanks([])).toEqual([]);
    });
});

describe('weightedScore', () => {
    it('renormalizes over present components', () => {
        const w = { ...weights, views: 1, likes: 1, comments: 0, shares: 2, likeCommentRatio: 0, shareCommentRatio: 0, engagementRate: 0, outlier: 0 };
        expect(weightedScore({ views: 1, likes: 0, shares: null }, w)).toBe(50);
        expect(weightedScore({ views: 1, likes: 1, shares: 1 }, w)).toBe(100);
        expect(weightedScore({}, w)).toBe(0);
    });
});

describe('rankVideos', () => {
    it('ranks an account outlier above a big-but-typical video when outlier weight dominates', () => {
        const vids = [
            // account "big": every video ~1M views
            video({ id: 'big1', handle: 'big', views: 1_000_000, likes: 50_000, comments: 1000, shares: 1000, followers: 5_000_000 }),
            video({ id: 'big2', handle: 'big', views: 1_100_000, likes: 50_000, comments: 1000, shares: 1000, followers: 5_000_000 }),
            video({ id: 'big3', handle: 'big', views: 900_000, likes: 50_000, comments: 1000, shares: 1000, followers: 5_000_000 }),
            // account "small": usually 10K, one video hit 200K
            video({ id: 's1', handle: 'small', views: 10_000, likes: 500, comments: 50, shares: 10, followers: 20_000 }),
            video({ id: 's2', handle: 'small', views: 12_000, likes: 500, comments: 50, shares: 10, followers: 20_000 }),
            video({ id: 'hit', handle: 'small', views: 200_000, likes: 30_000, comments: 300, shares: 4_000, followers: 20_000 }),
        ];
        const w = { views: 0, likes: 0, comments: 0, shares: 0, likeCommentRatio: 0, shareCommentRatio: 0, engagementRate: 0, outlier: 1 };
        const ranked = rankVideos(vids, { weights: w, normalizeWithin: 'all' });
        expect(ranked[0]?.video.id).toBe('hit');
        expect(ranked[0]?.rank).toBe(1);
        expect(ranked[0]?.score).toBe(100);
        expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('with default weights, the outlier with high shares and engagement wins', () => {
        const vids = [
            video({ id: 'a', views: 10_000, likes: 500, comments: 50, shares: 10 }),
            video({ id: 'b', views: 12_000, likes: 600, comments: 60, shares: 12 }),
            video({ id: 'c', views: 90_000, likes: 9_000, comments: 100, shares: 2_000 }),
        ];
        const ranked = rankVideos(vids, { weights, normalizeWithin: 'platform' });
        expect(ranked[0]?.video.id).toBe('c');
        expect(ranked[0]?.score).toBe(100);
        expect(ranked.at(-1)?.video.id).toBe('a');
    });

    it('drops missing shares from the weighted mean instead of treating them as zero', () => {
        const vids = [video({ id: 'x', platform: 'instagram', shares: null, views: 5000 }), video({ id: 'y', platform: 'instagram', shares: null, views: 1000 })];
        const ranked = rankVideos(vids, { weights, normalizeWithin: 'platform' });
        expect(ranked[0]?.components.shares).toBeNull();
        expect(ranked[0]?.components.shareCommentRatio).toBeNull();
        expect(ranked[0]?.video.id).toBe('x');
    });

    it('normalizes within platform so TikTok and IG are scored on their own scales', () => {
        const vids = [
            video({ id: 'tt-low', platform: 'tiktok', views: 1_000_000 }),
            video({ id: 'tt-high', platform: 'tiktok', views: 5_000_000 }),
            video({ id: 'ig-low', platform: 'instagram', views: 1_000 }),
            video({ id: 'ig-high', platform: 'instagram', views: 5_000 }),
        ];
        const r = rankVideos(vids, { weights: { ...weights, likes: 0, comments: 0, shares: 0, likeCommentRatio: 0, shareCommentRatio: 0, engagementRate: 0, outlier: 0, views: 1 }, normalizeWithin: 'platform' });
        const byId = Object.fromEntries(r.map((x) => [x.video.id, x.score]));
        expect(byId['ig-high']).toBe(byId['tt-high']);
        expect(byId['ig-low']).toBe(0);
    });
});

describe('selectDistinct', () => {
    it('skips a cross-post of an already selected video', () => {
        const vids = [
            video({ id: 'ig', platform: 'instagram', handle: 'brand', caption: 'heard someone’s birthday is coming up, see u tmrw', views: 3_000_000 }),
            video({ id: 'tt', platform: 'tiktok', handle: 'brand', caption: "heard someone's birthday is coming up, see u tmrw #fyp", views: 1_300_000 }),
            video({ id: 'other', platform: 'tiktok', handle: 'brand', caption: 'a completely different video', views: 900_000 }),
        ];
        const viewsOnly = { views: 1, likes: 0, comments: 0, shares: 0, likeCommentRatio: 0, shareCommentRatio: 0, engagementRate: 0, outlier: 0 };
        const ranked = rankVideos(vids, { weights: viewsOnly, normalizeWithin: 'all' });
        expect(selectDistinct(ranked, 2).map((r) => r.video.id)).toEqual(['ig', 'other']);
        expect(captionKey('Hello @x #y World!')).toBe('helloworld');
    });
});
