import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createRun, readJson } from '../src/run.js';
import { buildInstagramPostInput, buildTikTokPostInput, matchLink, parseLink } from '../src/sources/links.js';
import { rankStage } from '../src/stages/rank.js';
import { scrapeStage } from '../src/stages/scrape.js';
import { markRecreated } from '../src/state.js';
import type { Video } from '../src/types.js';

const video = (n: number, views: number, handle = 'acct', platform: Video['platform'] = 'tiktok'): Video => ({
    id: `${platform}:${n}`, platform, nativeId: String(n), handle, url: `https://www.tiktok.com/@${handle}/video/${n}`, caption: `video ${n}`,
    hashtags: [], postedAt: new Date().toISOString(), durationSeconds: 20, width: 1080, height: 1920, views, likes: views / 10, comments: views / 100, shares: views / 200, saves: null,
    followers: 100_000, videoUrl: `https://example.com/${n}.mp4`, coverUrl: null, subtitleUrls: [], transcript: null, isPinned: false, isPaid: false, hasShopProduct: false, music: null,
});

describe('parseLink', () => {
    it('reads TikTok and Instagram URLs', () => {
        expect(parseLink({ url: 'https://www.tiktok.com/@gymbro/video/7412345678901234567?is_from_webapp=1', note: '' })).toMatchObject({ platform: 'tiktok', nativeId: '7412345678901234567' });
        expect(parseLink({ url: 'https://vm.tiktok.com/ZMabc123/', note: '' })).toMatchObject({ platform: 'tiktok', nativeId: null });
        expect(parseLink({ url: 'https://www.instagram.com/reel/C9xYz_12AbC/?igsh=1', note: 'n' })).toMatchObject({ platform: 'instagram', nativeId: 'C9xYz_12AbC', note: 'n' });
    });
    it('rejects anything else', () => {
        expect(() => parseLink({ url: 'https://youtube.com/shorts/abc', note: '' })).toThrow(/TikTok and Instagram/);
        expect(() => parseLink({ url: 'https://www.instagram.com/someone/', note: '' })).toThrow(/post or reel/);
        expect(() => parseLink({ url: 'not a url', note: '' })).toThrow(/Not a URL/);
    });
});

describe('Apify inputs for links', () => {
    const config = parseConfig({ links: ['https://www.tiktok.com/@a/video/1'], product: { name: 'X', description: 'Y' } });
    it('asks the TikTok scraper for those posts only, with the video stored for download', () => {
        const input = buildTikTokPostInput([parseLink({ url: 'https://www.tiktok.com/@a/video/1', note: '' })], config);
        expect(input.postURLs).toEqual(['https://www.tiktok.com/@a/video/1']);
        expect(input.shouldDownloadVideos).toBe(true);
        expect(input).not.toHaveProperty('profiles');
    });
    it('uses directUrls for Instagram', () => {
        expect(buildInstagramPostInput([parseLink({ url: 'https://www.instagram.com/reel/Abc/', note: '' })])).toMatchObject({ directUrls: ['https://www.instagram.com/reel/Abc/'], resultsType: 'posts' });
    });
    it('matches results back to their link by id, or by position for a single link', () => {
        const links = [parseLink({ url: 'https://www.tiktok.com/@a/video/1', note: 'one' }), parseLink({ url: 'https://www.tiktok.com/@a/video/2', note: 'two' })];
        expect(matchLink(video(2, 10), links)?.note).toBe('two');
        expect(matchLink(video(3, 10), links)).toBeUndefined();
        expect(matchLink(video(9, 10), [parseLink({ url: 'https://vm.tiktok.com/ZMx/', note: 'short' })])?.note).toBe('short');
    });
});

describe('picked links in a run', () => {
    // One scraped account: an outlier (#1), and ordinary videos. Plus a picked video from another account that would fail every filter.
    const scraped = [video(1, 500_000), ...Array.from({ length: 6 }, (_, i) => video(10 + i, 9_000 + i * 500))];
    const pickedVideo = { ...video(99, 300, 'tiny'), postedAt: '2020-01-01T00:00:00Z' };

    async function setup(extra: Record<string, unknown> = {}) {
        const dir = await mkdtemp(join(tmpdir(), 'wvr-links-'));
        const fixtures = join(dir, 'fixtures.json');
        await writeFile(fixtures, JSON.stringify([...scraped, pickedVideo]));
        const config = parseConfig({
            name: 'links',
            accounts: [{ platform: 'tiktok', handle: 'acct' }],
            links: [{ url: 'https://www.tiktok.com/@tiny/video/99', note: 'the hook is a fake argument' }],
            product: { name: 'tenk', description: 'workout tracker', type: 'app' },
            scrape: { fixtures },
            topN: 1,
            ranking: { minOutlier: 3, minViews: 1000, maxAgeDays: 30 },
            ...extra,
        });
        const ctx = await createRun(config, { root: join(dir, 'runs'), log: silentLogger });
        return { ctx, stateRoot: join(dir, 'state') };
    }

    it('always selects a picked video, on top of topN, past the filters and the outlier floor', async () => {
        const { ctx, stateRoot } = await setup();
        await scrapeStage(ctx);
        const videos = await readJson<Video[]>(ctx, 'scrape/videos.json');
        expect(videos.find((v) => v.id === 'tiktok:99')?.pick).toEqual({ link: 'https://www.tiktok.com/@tiny/video/99', note: 'the hook is a fake argument' });
        const { selected } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).toEqual(['tiktok:99', 'tiktok:1']);
    });

    it('still skips a picked video already recreated for this product', async () => {
        const { ctx, stateRoot } = await setup();
        await markRecreated({ videoId: 'tiktok:99', product: 'tenk', runId: 'older', mode: 'draft', final: 'x.mp4' }, stateRoot);
        await scrapeStage(ctx);
        const { selected, excluded } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).toEqual(['tiktok:1']);
        expect(excluded.find((e) => e.id === 'tiktok:99')?.reason).toContain('already recreated');
    });

    it('works with links only', async () => {
        const { ctx, stateRoot } = await setup({ accounts: [] });
        await scrapeStage(ctx);
        const { selected } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).toEqual(['tiktok:99']);
    });
});
