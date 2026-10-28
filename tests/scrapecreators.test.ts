import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createRun, readCosts, readJson } from '../src/run.js';
import { parseLink } from '../src/sources/links.js';
import { normalizeScInstagram, normalizeScTikTok, ScrapeCreatorsClient, vttText } from '../src/sources/scrapecreators.js';
import { scrapeFromScrapeCreators, scrapeStage } from '../src/stages/scrape.js';
import type { Video } from '../src/types.js';

const tiktok = {
    success: true, credits_charged: 1,
    aweme_detail: {
        aweme_id: '7517', desc: 'rank up', create_time: 1750214725, author: { unique_id: 'lifter', follower_count: 1200 },
        statistics: { play_count: 500000, digg_count: 37000, comment_count: 505, share_count: 5720, collect_count: 2665 },
        video: { duration: 17200, width: 1080, height: 1920, play_addr: { url_list: ['https://v16.tiktokcdn-us.com/a.mp4'] } },
    },
    transcript: 'WEBVTT\n\n1\n00:00:00.100 --> 00:00:01.800\nTraining to rank up\n',
};
const instagram = {
    success: true, credits_charged: 1,
    data: { xdt_shortcode_media: {
        id: '3657', shortcode: 'DLD', taken_at_timestamp: 1750272151, video_duration: 12.4, video_play_count: 425901, video_url: 'https://scontent.cdninstagram.com/v.mp4',
        owner: { username: 'jane' }, edge_media_preview_like: { count: 22926 }, edge_media_preview_comment: { count: 299 },
        edge_media_to_caption: { edges: [{ node: { text: 'goosey life' } }] },
    } },
};

describe('Scrape Creators normalizers', () => {
    it('turns a TikTok response into a Video with a CDN url and transcript', () => {
        const v = normalizeScTikTok(tiktok, parseLink({ url: 'https://www.tiktok.com/@lifter/video/7517', note: '' })) as Video;
        expect(v).toMatchObject({ id: 'tiktok:7517', handle: 'lifter', views: 500000, shares: 5720, saves: 2665, durationSeconds: 17.2, videoUrl: 'https://v16.tiktokcdn-us.com/a.mp4', transcript: 'Training to rank up' });
        expect(v.postedAt).toMatch(/^2025-06-18/);
    });
    it('turns an Instagram response into a Video', () => {
        const v = normalizeScInstagram(instagram, parseLink({ url: 'https://www.instagram.com/reel/DLD/', note: '' }), 'hello') as Video;
        expect(v).toMatchObject({ id: 'instagram:3657', handle: 'jane', views: 425901, likes: 22926, comments: 299, caption: 'goosey life', transcript: 'hello', shares: null });
    });
    it('strips WebVTT down to text', () => {
        expect(vttText('WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.000\nhi\n\n2\n00:00:01 --> 00:00:02\nthere')).toBe('hi there');
        expect(vttText('')).toBeNull();
    });
});

describe('scrape stage with source=scrapecreators', () => {
    let server: Server;
    let base = '';
    beforeAll(async () => {
        server = createServer((req, res) => {
            const url = new URL(req.url ?? '', 'http://x');
            if (req.headers['x-api-key'] !== 'sc-test') return void res.writeHead(401).end('{}');
            const json = (x: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
            if (url.pathname === '/v2/tiktok/video') return json(tiktok);
            if (url.pathname === '/v1/instagram/post') return json(instagram);
            if (url.pathname === '/v2/instagram/media/transcript') return json({ success: true, credits_charged: 1, transcripts: [{ text: 'what she says' }] });
            res.writeHead(404).end('{}');
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        const addr = server.address();
        base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    });
    afterAll(() => server?.close());

    it('fetches every link once, marks them picked, and records credits', async () => {
        const config = parseConfig({
            links: ['https://www.tiktok.com/@lifter/video/7517', { url: 'https://www.instagram.com/reel/DLD/', note: 'nice hook' }],
            product: { name: 'tenk', description: 'workout tracker' }, scrape: { source: 'scrapecreators' },
        });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-sc-')), log: silentLogger });
        const result = await scrapeFromScrapeCreators(ctx, new ScrapeCreatorsClient({ apiKey: 'sc-test', baseUrl: base }));
        expect(result.videos.map((v) => v.id)).toEqual(['tiktok:7517', 'instagram:3657']);
        expect(result.videos[1]?.pick).toEqual({ link: 'https://www.instagram.com/reel/DLD/', note: 'nice hook' });
        expect(result.videos[1]?.transcript).toBe('what she says');
        expect((await readCosts(ctx)).find((c) => c.service === 'scrapecreators')?.item).toBe('links: 3 credits');
    });

    it('refuses accounts (links only)', async () => {
        const config = parseConfig({ accounts: [{ platform: 'tiktok', handle: 'x' }], product: { name: 'tenk', description: 'y' }, scrape: { source: 'scrapecreators' } });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-sc-')), log: silentLogger });
        process.env.SCRAPECREATORS_API_KEY = 'sc-test';
        process.env.SCRAPECREATORS_BASE_URL = base;
        await expect(scrapeStage(ctx)).rejects.toThrow(/links only/);
        delete process.env.SCRAPECREATORS_API_KEY;
        delete process.env.SCRAPECREATORS_BASE_URL;
        await expect(readJson(ctx, 'scrape/videos.json')).rejects.toThrow();
    });
});
