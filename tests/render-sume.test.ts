/**
 * The draft render path against a local fake Sume API (shapes from sume.com/docs): presigned upload, one cast
 * still per person in frame, video jobs polled to completion, result artifacts downloaded and stitched.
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
import type { ShotList } from '../src/recreate/schema.js';
import { createRun, readCosts, writeJson } from '../src/run.js';
import { renderStage } from '../src/stages/render.js';
import type { RankedVideo } from '../src/types.js';

let server: Server;
let base = '';
let clipPath = '';
let productImage = '';
const jobs: { router: string; body: Record<string, unknown>; idem?: string }[] = [];

beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wvr-sume-'));
    clipPath = join(dir, 'clip.mp4');
    productImage = join(dir, 'can.jpg');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=480x854:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', clipPath]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', productImage]);
    const polls = new Map<string, number>();
    const json = (res: import('node:http').ServerResponse, status: number, data: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    server = createServer((req, res) => {
        let body = '';
        req.on('data', (d) => (body += d));
        req.on('end', () => {
            const url = req.url ?? '';
            if (url === '/media/clip.mp4') return res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(readFileSync(clipPath));
            if (url.startsWith('/media/')) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(readFileSync(productImage));
            if (req.method === 'PUT' && url.startsWith('/put/')) return res.writeHead(req.headers.authorization ? 400 : 200).end();
            if (req.headers.authorization !== 'Bearer sume_test') return json(res, 401, { error: { code: 'unauthorized', message: 'Missing or invalid API key.' } });
            if (url === '/v1/files/generate-upload-url') {
                const { size_bytes } = JSON.parse(body) as { size_bytes: number };
                return json(res, 201, { data: { public_url: `${base}/media/uploaded.jpg`, upload_url: `${base}/put/1`, upload_method: 'PUT', upload_headers: { 'content-type': 'image/jpeg', 'content-length': String(size_bytes) } } });
            }
            const gen = url.match(/^\/v1\/(video|image)-router\/generate$/);
            if (gen) {
                jobs.push({ router: gen[1] as string, body: JSON.parse(body) as Record<string, unknown>, idem: req.headers['idempotency-key'] as string | undefined });
                const id = `job_${gen[1]}_${jobs.length}`;
                return json(res, 202, { data: { job: { id, status: 'queued' }, status_url: `${base}/v1/jobs/${id}/status`, result_url: `${base}/v1/jobs/${id}/result`, next_poll_after_seconds: 0 } });
            }
            const st = url.match(/^\/v1\/jobs\/([^/]+)\/(status|result)$/);
            if (st) {
                const id = st[1] as string;
                if (st[2] === 'status') {
                    const n = (polls.get(id) ?? 0) + 1;
                    polls.set(id, n);
                    const done = n >= 2;
                    return json(res, 200, { data: { job_id: id, sume_status: done ? 'completed' : 'processing', terminal: done, next_poll_after_seconds: 0 } });
                }
                const isVideo = id.includes('video');
                return json(res, 200, { data: { job_id: id, status: 'COMPLETED', result: { artifacts: [{ type: isVideo ? 'video' : 'image', url: `${base}/media/${isVideo ? 'clip.mp4' : `${id}.png`}` }] } } });
            }
            res.writeHead(404).end();
        });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    process.env.SUME_BASE_URL = base;
    process.env.SUME_API_KEY = 'sume_test';
});

afterAll(() => {
    server?.close();
    delete process.env.SUME_BASE_URL;
    delete process.env.SUME_API_KEY;
});

describe('draft render against a fake Sume', () => {
    it('makes one still per person in frame, sends Wan jobs with only their references, and books Sume costs', async () => {
        const config = parseConfig({
            name: 'sume-fake',
            accounts: [{ platform: 'tiktok', handle: 'acct' }],
            product: { name: 'Fizz', description: 'drink', images: [productImage] },
            render: { mode: 'live', strategy: 'shots', resolution: '480p', pollIntervalMs: 1000 },
            budget: { maxUsdPerRun: 5, maxUsdPerVideo: 5 },
        });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-sume-runs-')), log: silentLogger });
        const ranked = { rank: 1, score: 90, video: { id: 'tiktok:9', platform: 'tiktok', handle: 'acct' }, signals: {}, components: {} } as unknown as RankedVideo;
        await writeJson(ctx, 'rank/selected.json', [ranked]);
        const shot = (index: number, inFrame: string[], usesProductImage: boolean) => ({
            index, sourceShotIndex: index, beat: 'demo', durationSeconds: 3, framing: 'medium', camera: 'phone held low by a player', setting: '', subject: '', action: '',
            firstFrame: '', lastFrame: '', visualPrompt: `Shot ${index}`, onScreenText: '', voiceoverLine: 'line', transition: 'hard cut', usesProductImage, usesPresenter: true, inFrame, speaker: inFrame[0] ?? '', talksToCamera: false,
        });
        const shotList = {
            title: 't', concept: 'c', hook: { spokenLine: '', onScreenText: '', pattern: '' }, presenter: { description: 'two friends', voice: 'conversational' },
            cast: [
                { name: 'Maya', tag: 'woman in gray sweatshirt', look: 'woman about 23', demeanor: 'dry' },
                { name: 'Tess', tag: 'woman in green cardigan', look: 'woman about 25', demeanor: 'quiet' },
                { name: 'Ana', tag: 'woman in denim', look: 'woman about 30', demeanor: 'calm' },
            ],
            set: 'a lived-in kitchen', textStyle: '', script: '', shots: [shot(1, ['Maya'], false), shot(2, ['Maya', 'Tess'], true)], caption: '', hashtags: [], cta: '', complianceNotes: [],
        } satisfies ShotList;
        await writeJson(ctx, 'videos/tiktok_9/shotlist.json', { videoId: 'tiktok:9', writer: 'test', model: null, createdAt: '', shotList });

        const [manifest] = await renderStage(ctx, { stateRoot: await mkdtemp(join(tmpdir(), 'wvr-sume-state-')) });

        expect(existsSync(join(ctx.dir, 'videos/tiktok_9/final.mp4'))).toBe(true);
        const stills = jobs.filter((j) => j.router === 'image');
        // Ana never appears in a shot, so no still is made for her.
        expect(stills.length).toBe(2);
        expect(stills[0]?.body).toMatchObject({ model: 'seedream-5-lite', aspect_ratio: '9:16' });
        expect(String(stills[0]?.body.prompt)).toContain('Relaxed neutral expression, mouth closed');
        const videos = jobs.filter((j) => j.router === 'video');
        expect(videos.map((v) => v.body.model)).toEqual(['wan-3.0', 'wan-3.0']);
        expect(videos.every((v) => v.idem)).toBe(true);
        const shot1 = videos.find((v) => String(v.body.prompt).startsWith('Shot 1'));
        const shot2 = videos.find((v) => String(v.body.prompt).startsWith('Shot 2'));
        expect((shot1?.body.reference_image_urls as string[]).length).toBe(1);
        expect(shot2?.body.reference_image_urls).toContain(`${base}/media/uploaded.jpg`);
        expect((shot2?.body.reference_image_urls as string[]).length).toBe(3);
        expect(manifest?.provider).toBe('sume');
        expect(manifest?.shots.map((s) => s.status)).toEqual(['completed', 'completed']);
        const costs = await readCosts(ctx);
        // 2 stills at $0.04 + 2 Wan 480p shots of 3s at $0.05/s.
        expect(costs.filter((c) => c.service === 'sume').reduce((t, c) => t + c.usd, 0)).toBeCloseTo(0.08 + 0.3, 5);
    }, 60_000);

    it('storyboards: one set still, keyframes composed from set + people in frame + product, then image-to-video', async () => {
        const before = jobs.length;
        const config = parseConfig({
            name: 'sume-board',
            accounts: [{ platform: 'tiktok', handle: 'acct' }],
            product: { name: 'Fizz', description: 'drink', images: [productImage] },
            render: { mode: 'live', strategy: 'shots', model: 'seedance-2.5', resolution: '480p', pollIntervalMs: 1000 },
            budget: { maxUsdPerRun: 5, maxUsdPerVideo: 5 },
        });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-board-runs-')), log: silentLogger });
        const ranked = { rank: 1, score: 90, video: { id: 'tiktok:10', platform: 'tiktok', handle: 'acct' }, signals: {}, components: {} } as unknown as RankedVideo;
        await writeJson(ctx, 'rank/selected.json', [ranked]);
        const shot = (index: number, inFrame: string[], usesProductImage: boolean) => ({
            index, sourceShotIndex: index, beat: 'demo', durationSeconds: 3, framing: 'medium', camera: 'phone held low by Maya, swung quickly right', setting: '', subject: '', action: '',
            firstFrame: `Frame ${index}: Maya on the left looking at the game`, lastFrame: index === 2 ? 'Tess on the right, Maya cut off at the left edge' : '', visualPrompt: `0-1.5s: Maya spins. 1.5-3s: Tess laughs once.`, onScreenText: '', voiceoverLine: 'line', transition: 'hard cut',
            usesProductImage, usesPresenter: true, inFrame, speaker: 'Maya', talksToCamera: false,
        });
        const shotList = {
            title: 't', concept: 'c', hook: { spokenLine: '', onScreenText: '', pattern: '' }, presenter: { description: 'two friends', voice: 'conversational' },
            cast: [
                { name: 'Maya', tag: 'woman in gray sweatshirt', look: 'woman about 23', demeanor: 'dry' },
                { name: 'Tess', tag: 'woman in green cardigan', look: 'woman about 25', demeanor: 'quiet' },
            ],
            set: 'a lived-in kitchen', textStyle: '', script: '', shots: [shot(1, ['Maya'], false), shot(2, ['Maya', 'Tess'], true)], caption: '', hashtags: [], cta: '', complianceNotes: [],
        } satisfies ShotList;
        await writeJson(ctx, 'videos/tiktok_10/shotlist.json', { videoId: 'tiktok:10', writer: 'test', model: null, createdAt: '', shotList });

        const [manifest] = await renderStage(ctx, { stateRoot: await mkdtemp(join(tmpdir(), 'wvr-board-state-')) });

        const mine = jobs.slice(before);
        const images = mine.filter((j) => j.router === 'image');
        const set = images.find((j) => String(j.body.prompt).includes('empty room'));
        expect(set?.body.model).toBe('nano-banana-2.1');
        const keyframes = images.filter((j) => String(j.body.prompt).startsWith('A single frame grabbed'));
        // Two first frames plus one end frame for shot 2, whose camera moves to Tess.
        expect(keyframes.length).toBe(3);
        expect(keyframes.some((j) => String(j.body.prompt).includes('Tess on the right, Maya cut off'))).toBe(true);
        expect(String(set?.body.prompt)).toContain('Leave out every drink can');
        const k2 = keyframes.find((j) => String(j.body.prompt).includes('Frame 2'));
        // set still + Maya + Tess + product photo, in that order, and the prompt says which image is which.
        expect((k2?.body.image_urls as string[]).length).toBe(4);
        expect(String(k2?.body.prompt)).toContain('Image 4 is the product');
        const videos = mine.filter((j) => j.router === 'video');
        expect(videos.length).toBe(2);
        for (const v of videos) {
            expect(v.body.model).toBe('seedance-2.5');
            expect(String(v.body.image_url)).toMatch(/\/media\/job_image_/);
            expect(v.body.reference_image_urls).toBeUndefined();
            // Names become visual tags in the motion prompt.
            expect(String(v.body.prompt)).toContain('the woman in gray sweatshirt spins');
            expect(String(v.body.prompt)).not.toContain('Maya');
        }
        const v1 = videos.find((v) => String(v.body.prompt).includes('spins') && !v.body.end_image_url);
        const withEnd = videos.filter((v) => v.body.end_image_url);
        expect(v1).toBeDefined();
        expect(withEnd.length).toBe(1);
        expect(withEnd[0]?.body.end_image_url).not.toBe(withEnd[0]?.body.image_url);
        expect(existsSync(join(ctx.dir, 'videos/tiktok_10/render/keyframes/shot-02-end.png'))).toBe(true);
        expect(manifest?.storyboard).toBe(true);
        expect(existsSync(join(ctx.dir, 'videos/tiktok_10/render/seedance-2.5-480p-shots/final.mp4'))).toBe(true);
        expect(existsSync(join(ctx.dir, 'videos/tiktok_10/render/keyframes/shot-02.png'))).toBe(true);
    }, 60_000);

    it('single take: one generation for the whole video with every person and the product as references, text on a timeline', async () => {
        const before = jobs.length;
        const config = parseConfig({
            name: 'sume-take',
            accounts: [{ platform: 'tiktok', handle: 'acct' }],
            product: { name: 'Fizz', description: 'drink', images: [productImage] },
            render: { mode: 'live', resolution: '480p', pollIntervalMs: 1000 },
            budget: { maxUsdPerRun: 5, maxUsdPerVideo: 5 },
        });
        expect(config.render.strategy).toBe('single');
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-take-runs-')), log: silentLogger });
        const ranked = { rank: 1, score: 90, video: { id: 'tiktok:11', platform: 'tiktok', handle: 'acct' }, signals: {}, components: {} } as unknown as RankedVideo;
        await writeJson(ctx, 'rank/selected.json', [ranked]);
        const shot = (index: number, inFrame: string[], speaker: string, line: string) => ({
            index, sourceShotIndex: index, beat: 'demo', durationSeconds: 4, framing: 'medium', camera: 'phone held low by a friend', setting: '', subject: '', action: '',
            firstFrame: '', lastFrame: '', visualPrompt: '0-2s: Maya spins the wheel. 2-4s: Tess leans back', onScreenText: 'playing the letter game', voiceoverLine: line, transition: 'whip pan',
            usesProductImage: index === 2, usesPresenter: true, inFrame, speaker, talksToCamera: false,
        });
        const shotList = {
            title: 't', concept: 'c', hook: { spokenLine: '', onScreenText: '', pattern: '' }, presenter: { description: 'two friends', voice: 'conversational, fast' },
            cast: [
                { name: 'Maya', tag: 'woman in gray sweatshirt', look: 'woman about 23', demeanor: 'dry' },
                { name: 'Tess', tag: 'woman in green cardigan', look: 'woman about 25', demeanor: 'quiet' },
            ],
            set: 'a lived-in kitchen with two Fizz cans on the table', textStyle: '', script: '', shots: [shot(1, ['Maya'], 'Maya', 'bip bop'), shot(2, ['Maya', 'Tess'], 'Tess', 'zero sugar')], caption: '', hashtags: [], cta: '', complianceNotes: [],
        } satisfies ShotList;
        await writeJson(ctx, 'videos/tiktok_11/shotlist.json', { videoId: 'tiktok:11', writer: 'test', model: null, createdAt: '', shotList });

        const [manifest] = await renderStage(ctx, { stateRoot: await mkdtemp(join(tmpdir(), 'wvr-take-state-')) });

        const mine = jobs.slice(before);
        const videos = mine.filter((j) => j.router === 'video');
        expect(videos.length).toBe(1);
        const take = videos[0]?.body as Record<string, unknown>;
        expect(take).toMatchObject({ model: 'wan-3.0', duration: 8, resolution: '480p' });
        // Starts from the composed opening frame, with no reference images (Sume refuses both together).
        expect(String(take.image_url)).toMatch(/\/media\/job_image_/);
        expect(take.reference_image_urls).toBeUndefined();
        const opening = mine.find((j) => j.router === 'image' && String(j.body.prompt).includes('Put one of these cans on the table in the foreground'));
        // set still + every player (Maya and Tess) + the product photo
        expect((opening?.body.image_urls as string[]).length).toBe(4);
        expect(String(opening?.body.prompt)).toContain('every person below is visible');
        expect(String(take.prompt)).toContain('Product: a Fizz can exactly like the product reference photo');
        const prompt = String(take.prompt);
        expect(prompt).toContain('single take with no cuts');
        expect(prompt).toContain('0-2s: the woman in gray sweatshirt spins the wheel');
        // Shot 2's beats are shifted onto the take's timeline.
        expect(prompt).toContain('4-6s: the woman in gray sweatshirt spins');
        expect(prompt).toContain('The woman in green cardigan says to the others: "zero sugar"');
        expect(prompt).toContain('Each person keeps one natural, ordinary voice for the whole video');
        expect(prompt).not.toMatch(/\bMaya\b|\bTess\b/);
        // No per-shot keyframes in single-take mode: the cast stills, the set still and the opening frame.
        expect(mine.filter((j) => j.router === 'image').length).toBe(4);
        expect(manifest?.strategy).toBe('single');
        expect(existsSync(join(ctx.dir, 'videos/tiktok_11/render/wan-3.0-480p/final.mp4'))).toBe(true);
    }, 60_000);
});
