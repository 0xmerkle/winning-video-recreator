import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createRun, writeJson } from '../src/run.js';
import { buildInstagramReelUrlInput } from '../src/sources/instagram.js';
import { buildTikTokPostInput } from '../src/sources/tiktok.js';
import { rankStage } from '../src/stages/rank.js';
import { urlPlatform } from '../src/stages/scrape.js';
import { markRecreated } from '../src/state.js';
import type { Video } from '../src/types.js';

const product = { name: 'Fizz', description: 'drink' };
const tt = 'https://www.tiktok.com/@bloom/video/7696918864554200333';
const ig = 'https://www.instagram.com/reel/DeNVMOLuivn/';

describe('copy mode', () => {
    it('accepts a config with URLs and no accounts, and rejects one with neither', () => {
        expect(parseConfig({ product, scrape: { urls: [tt] } }).scrape.urls).toEqual([tt]);
        expect(() => parseConfig({ product })).toThrow(/at least one account, or give video URLs/);
    });

    it('routes URLs to the right scraper with single-post inputs', () => {
        const config = parseConfig({ product, scrape: { urls: [tt, ig], newerThan: '30 days' } });
        expect(urlPlatform(tt)).toBe('tiktok');
        expect(urlPlatform(ig)).toBe('instagram');
        expect(() => urlPlatform('https://youtube.com/shorts/x')).toThrow(/Not a TikTok or Instagram URL/);
        const t = buildTikTokPostInput([tt], config);
        expect(t).toMatchObject({ postURLs: [tt], shouldDownloadVideos: true });
        expect(t).not.toHaveProperty('profiles');
        expect(t).not.toHaveProperty('oldestPostDateUnified');
        const i = buildInstagramReelUrlInput([ig], config);
        expect(i).toMatchObject({ username: [ig], resultsLimit: 1 });
        expect(i).not.toHaveProperty('onlyPostsNewerThan');
    });

    it('selects every scraped post, even below the floor and already recreated', async () => {
        const config = parseConfig({ product, scrape: { urls: [tt] }, topN: 1, ranking: { minOutlier: 10, minViews: 1_000_000 } });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-copy-')), log: silentLogger });
        const video: Video = {
            id: 'tiktok:1', platform: 'tiktok', nativeId: '1', handle: 'bloom', url: tt, caption: 'x', hashtags: [], postedAt: '2020-01-01T00:00:00Z', durationSeconds: 20,
            width: 1080, height: 1920, views: 500, likes: 10, comments: 1, shares: 0, saves: null, followers: 1000, videoUrl: 'https://example.com/1.mp4', coverUrl: null,
            subtitleUrls: [], transcript: null, isPinned: true, isPaid: true, hasShopProduct: false, music: null,
        };
        await writeJson(ctx, 'scrape/videos.json', [video]);
        const stateRoot = await mkdtemp(join(tmpdir(), 'wvr-copy-state-'));
        await markRecreated({ videoId: 'tiktok:1', product: 'Fizz', runId: 'older', mode: 'live', final: 'x.mp4' }, stateRoot);
        const { selected } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).toEqual(['tiktok:1']);
    });
});
