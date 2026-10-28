import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { buildPresenterImageRequest, buildShotRequest } from '../src/render/models.js';
import { mapSumeStatus, SumeClient, sumeRoute, usdFromEstimate } from '../src/render/sume.js';
import type { PlannedShot, ShotList } from '../src/recreate/schema.js';

const config = parseConfig({
    links: ['https://www.tiktok.com/@a/video/1'],
    product: { name: 'tenk', description: 'workout tracker', images: ['assets/tenk/icon.png', 'https://example.com/screen.png'] },
    render: { provider: 'sume', model: 'wan-3.0' },
});

const shot = (over: Partial<PlannedShot>): PlannedShot => ({
    index: 1, sourceShotIndex: 1, beat: 'hook', durationSeconds: 1.2, framing: 'close-up', camera: 'handheld', setting: 'gym', subject: 'PRESENTER',
    action: 'talks', visualPrompt: 'A lifter talks to camera.', onScreenText: '', voiceoverLine: 'No way.', transition: 'cut',
    usesProductImage: false, usesPresenter: true, screenRecording: '', delivery: '', ...over,
});
const list = { presenter: { description: 'man in his 20s, grey tee', voice: 'upbeat' } } as ShotList;

describe('Sume requests', () => {
    it('builds a flat Video Router body with only public references', () => {
        const req = buildShotRequest(shot({ usesProductImage: true }), list, { presenterImageUrl: 'https://media.sume.com/a.png', productImageUrls: ['<upload:assets/tenk/icon.png>', 'https://example.com/screen.png'] }, config, 'draft');
        expect(req.modelPath).toBe('sume/video/wan-3.0');
        expect(req.body).toMatchObject({ model: 'wan-3.0', duration: 2, resolution: '480p', aspect_ratio: '9:16', generate_audio: true });
        expect(req.body.reference_image_urls).toEqual(['https://media.sume.com/a.png', 'https://example.com/screen.png']);
        expect(sumeRoute(req.modelPath)).toEqual({ route: '/v1/video-router/generate', model: 'wan-3.0' });
    });
    it('clamps durations per model and omits references when there are none', () => {
        const mini = parseConfig({ ...config, render: { ...config.render, model: 'seedance-2-mini' } });
        const req = buildShotRequest(shot({ durationSeconds: 20, usesPresenter: false }), list, { presenterImageUrl: null, productImageUrls: [] }, mini, 'draft');
        expect(req.body.duration).toBe(15);
        expect(req.body).not.toHaveProperty('reference_image_urls');
    });
    it('makes the presenter still with a Sume image model', () => {
        expect(buildPresenterImageRequest(list, config)).toMatchObject({ modelPath: 'sume/image/nano-banana-2.1', body: { model: 'nano-banana-2.1', aspect_ratio: '9:16' } });
    });
    it('rejects models the provider does not have', () => {
        expect(() => parseConfig({ ...config, render: { provider: 'sume', model: 'kling-3.0-std' } })).toThrow(/not available/);
    });
    it('reads statuses and estimates in any of their shapes', () => {
        expect(mapSumeStatus({ sume_status: 'processing' })).toBe('in_progress');
        expect(mapSumeStatus({ status: 'COMPLETED' })).toBe('completed');
        expect(usdFromEstimate({ data: { usd: '0.10' } })).toBe(0.1);
        expect(usdFromEstimate({ estimated_usd_micros: 150000 })).toBe(0.15);
        expect(usdFromEstimate({ credits: 5 })).toBeNull();
    });
});

describe('SumeClient against a fake API', () => {
    let server: Server;
    let base = '';
    const seen: { method: string; url: string; body: Record<string, unknown>; idem?: string }[] = [];
    let polls = 0;

    beforeAll(async () => {
        server = createServer((req, res) => {
            let raw = '';
            req.on('data', (d) => (raw += d));
            req.on('end', () => {
                const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
                seen.push({ method: req.method ?? '', url: req.url ?? '', body, idem: req.headers['idempotency-key'] as string | undefined });
                if (req.headers.authorization !== 'Bearer test-key') return void res.writeHead(401).end('{}');
                const json = (code: number, x: unknown) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: x }));
                if (req.url === '/v1/video-router/generate') return json(202, { request_id: 'job_1', job_id: 'job_1', status_url: `${base}/v1/jobs/job_1/status` });
                if (req.url === '/v1/jobs/job_1/status') return json(200, { sume_status: ++polls < 2 ? 'processing' : 'completed', terminal: polls >= 2 });
                if (req.url === '/v1/jobs/job_1/result') return json(200, { result: { artifacts: [{ url: 'https://media.sume.com/artifacts/v.mp4', type: 'video', content_type: 'video/mp4' }] } });
                if (req.url === '/v1/open/estimate') return json(200, { usd: 0.2 });
                json(404, {});
            });
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        const addr = server.address();
        base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    });
    afterAll(() => server?.close());

    it('submits async with an idempotency key, polls to completion and returns the artifact URL', async () => {
        const client = new SumeClient({ apiKey: 'test-key', baseUrl: base });
        const est = await client.estimate('sume/video/wan-3.0', { model: 'wan-3.0', prompt: 'x', duration: 4 });
        expect(est?.usd).toBe(0.2);
        expect(seen.find((s) => s.url === '/v1/open/estimate')?.body).toEqual({ model: 'wan-3.0', input: { prompt: 'x', duration: 4 } });
        const handle = await client.submit('sume/video/wan-3.0', { model: 'wan-3.0', prompt: 'x', duration: 4 }, 'run-1-shot-1');
        const sub = seen.find((s) => s.url === '/v1/video-router/generate');
        expect(sub?.body.mode).toBe('async');
        expect(sub?.idem).toBe('run-1-shot-1');
        const res = await client.wait(handle, { pollMs: 10, timeoutMs: 60_000 });
        expect(res).toMatchObject({ status: 'completed', video: { url: 'https://media.sume.com/artifacts/v.mp4' } });
    });
    it('refuses uploads (Sume takes public URLs only)', async () => {
        await expect(new SumeClient({ apiKey: 'test-key', baseUrl: base }).uploadFile('a.png')).rejects.toThrow(/no upload API/);
    });
});
