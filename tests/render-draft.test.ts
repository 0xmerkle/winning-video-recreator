/**
 * Integration test for the draft render path against a local fake Higgsfield server:
 * submit -> poll (queued, in_progress, completed) -> download -> stitch, plus budget skipping
 * and the "concurrent requests" retry. No real API calls.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { stubShotList } from '../src/recreate/stub.js';
import { createRun, readCosts, writeJson } from '../src/run.js';
import { renderStage } from '../src/stages/render.js';
import type { RankedVideo } from '../src/types.js';
import { stubAnalyzer } from '../src/analyzers/stub.js';

let server: Server;
let base = '';
let clipPath = '';
let productImage = '';
let uploads = 0;
const submitted: { path: string; body: Record<string, unknown>; idem: string | undefined }[] = [];
let rejectFirstForConcurrency = true;

beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wvr-hf-'));
    clipPath = join(dir, 'clip.mp4');
    productImage = join(dir, 'product.jpg');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', productImage]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=480x854:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', clipPath]);
    const polls = new Map<string, number>();
    server = createServer((req, res) => {
        let body = '';
        req.on('data', (d) => (body += d));
        req.on('end', () => {
            const url = req.url ?? '';
            // Output media is served from a public CDN URL: no auth header.
            if (url === '/clip.mp4') {
                res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(readFileSync(clipPath));
                return;
            }
            // Presigned storage PUT: no Higgsfield credentials.
            if (req.method === 'PUT' && url.startsWith('/put/')) {
                res.writeHead(200).end();
                return;
            }
            if (req.headers.authorization !== 'Key test-id:test-secret') {
                res.writeHead(401).end('{"detail":"bad auth"}');
                return;
            }
            if (url.startsWith('/estimate/')) {
                res.writeHead(404).end('{"detail":"no estimate"}');
                return;
            }
            const status = url.match(/^\/requests\/([^/]+)\/status$/);
            if (status) {
                const id = status[1] as string;
                const n = (polls.get(id) ?? 0) + 1;
                polls.set(id, n);
                const s = n === 1 ? 'queued' : n === 2 ? 'in_progress' : 'completed';
                const isImage = id.startsWith('img');
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(
                    JSON.stringify({ request_id: id, status: s, ...(s === 'completed' ? (isImage ? { images: [{ url: `${base}/clip.mp4` }] } : { video: { url: `${base}/clip.mp4` } }) : {}) }),
                );
                return;
            }
            if (req.method === 'POST' && url === '/files/generate-upload-url') {
                uploads++;
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ public_url: `${base}/u/${uploads}.jpg`, upload_url: `${base}/put/${uploads}` }));
                return;
            }
            if (req.method === 'POST') {
                if (rejectFirstForConcurrency) {
                    rejectFirstForConcurrency = false;
                    res.writeHead(400).end('{"detail":"Maximum number of concurrent requests (4) has been reached."}');
                    return;
                }
                const parsed = JSON.parse(body || '{}') as Record<string, unknown>;
                submitted.push({ path: url, body: parsed, idem: req.headers['idempotency-key'] as string | undefined });
                const id = `${url.includes('soul') ? 'img' : 'vid'}-${submitted.length}`;
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(
                    JSON.stringify({ status: 'queued', request_id: id, status_url: `${base}/requests/${id}/status`, cancel_url: `${base}/requests/${id}/cancel` }),
                );
                return;
            }
            res.writeHead(404).end();
        });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    process.env.HF_BASE_URL = base;
    process.env.HF_API_KEY = 'test-id:test-secret';
});

afterAll(() => {
    server?.close();
    delete process.env.HF_BASE_URL;
    delete process.env.HF_API_KEY;
});

describe('draft render against a fake Higgsfield', () => {
    it('submits 9:16 shots, polls to completion, stitches, and enforces the budget', async () => {
        const config = parseConfig({
            name: 'hf-fake',
            accounts: [{ platform: 'tiktok', handle: 'acct' }],
            product: { name: 'Fluentli', description: 'language app', keyBenefits: ['5 minute sessions', 'speak out loud'], cta: 'Link in bio', images: [productImage] },
            render: { mode: 'live', provider: 'higgsfield', model: 'seedance-2.5', resolution: '480p', pollIntervalMs: 1000, concurrency: 2 },
            // 4s minimum per Seedance shot at Higgsfield's 480p rate ($0.2056/s) = $0.82 per shot. Allow presenter image + 3 shots.
            budget: { maxUsdPerRun: 2.7, maxUsdPerVideo: 2.7, usdPerImage: 0.1 },
        });
        const root = await mkdtemp(join(tmpdir(), 'wvr-runs-'));
        const ctx = await createRun(config, { root, log: process.env.DEBUG_TEST ? (await import("../src/lib/log.js")).consoleLogger : silentLogger });
        const ranked: RankedVideo = {
            rank: 1,
            score: 90,
            video: {
                id: 'tiktok:1', platform: 'tiktok', nativeId: '1', handle: 'acct', url: 'https://www.tiktok.com/@acct/video/1', caption: 'POV: you finally get it',
                hashtags: [], postedAt: null, durationSeconds: 15, width: 1080, height: 1920, views: 1000, likes: 100, comments: 10, shares: 5, saves: null,
                followers: 1000, videoUrl: null, coverUrl: null, subtitleUrls: [], transcript: null, isPinned: false, isPaid: false, hasShopProduct: false, music: null,
            },
            signals: { views: 1000, likes: 100, comments: 10, shares: 5, likeCommentRatio: 10, shareCommentRatio: 0.5, engagementRate: 0.1, engagementBasis: 'followers', accountMedianViews: 500, outlierScore: 2 },
            components: {},
        };
        await writeJson(ctx, 'rank/selected.json', [ranked]);
        const { breakdown } = await stubAnalyzer.analyze(ctx, { ranked, videoPath: null, transcript: null, workDir: ctx.dir });
        const shotList = stubShotList(breakdown, config.product, 6);
        await writeJson(ctx, 'videos/tiktok_1/shotlist.json', { videoId: 'tiktok:1', writer: 'stub', model: null, createdAt: '', shotList });

        const stateRoot = await mkdtemp(join(tmpdir(), 'wvr-state-'));
        const [manifest] = await renderStage(ctx, { stateRoot });
        expect(manifest).toBeDefined();
        expect(existsSync(join(ctx.dir, 'videos/tiktok_1/final.mp4'))).toBe(true);

        const videoSubs = submitted.filter((s) => s.path.includes('seedance'));
        expect(videoSubs.length).toBe(3);
        for (const s of videoSubs) {
            expect(s.body.aspect_ratio).toBe('9:16');
            expect(s.body.resolution).toBe('480p');
            expect(s.body.duration as number).toBeGreaterThanOrEqual(4);
            expect(s.idem).toBeTruthy();
        }
        // presenter still was generated first and passed as a reference to presenter shots
        expect(submitted[0]?.path).toContain('soul');
        expect(videoSubs.some((s) => Array.isArray(s.body.image_urls))).toBe(true);

        const statuses = manifest?.shots.map((s) => s.status) ?? [];
        expect(statuses.filter((s) => s === 'completed').length).toBe(3);
        expect(statuses.filter((s) => s === 'skipped-budget').length).toBe(shotList.shots.length - 3);
        const spent = (await readCosts(ctx)).filter((c) => c.service === 'higgsfield').reduce((t, c) => t + c.usd, 0);
        expect(spent).toBeLessThanOrEqual(2.7);

        // Re-render with an unchanged shot list: the uploaded product image is reused, so every request body
        // matches and no shot is generated (or paid for) again.
        const before = submitted.length;
        const [again] = await renderStage(ctx, { stateRoot });
        expect(uploads).toBe(1);
        expect(submitted.length).toBe(before);
        expect(again?.shots.filter((s) => s.status === 'cached').length).toBe(3);

        // A real render is remembered for this product, so the next run skips the video.
        const { readRecreated, recreatedKey } = await import('../src/state.js');
        expect((await readRecreated(stateRoot))[recreatedKey('Fluentli', 'tiktok:1')]?.runId).toBe(ctx.runId);
    }, 120_000);
});
