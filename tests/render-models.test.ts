import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { buildShotPrompt, buildShotRequest } from '../src/render/models.js';
import type { PlannedShot, ShotList } from '../src/recreate/schema.js';

const config = parseConfig({
    name: 'wan',
    accounts: [{ platform: 'tiktok', handle: 'acct' }],
    product: { name: 'Fluentli', description: 'language app', keyBenefits: ['5 minute sessions'], cta: 'Link in bio' },
});

const shot = (over: Partial<PlannedShot>): PlannedShot => ({
    index: 1, sourceShotIndex: 1, beat: 'hook', durationSeconds: 1.5, framing: 'close-up', camera: 'handheld', setting: 'kitchen', subject: 'PRESENTER',
    action: 'talks', visualPrompt: 'A presenter talks to camera.', onScreenText: '', voiceoverLine: 'Wait, this works?', transition: 'hard cut',
    usesProductImage: false, usesPresenter: true, screenRecording: '', delivery: '', ...over,
});

const list = { presenter: { description: 'woman in her 20s, denim jacket', voice: 'upbeat' } } as ShotList;

describe('Wan 3.0 adapter', () => {
    it('is the default model and keeps short shots short (2s minimum)', () => {
        expect(config.render.model).toBe('wan-3.0');
        const req = buildShotRequest(shot({}), list, { presenterImageUrl: null, productImageUrls: [] }, config, 'draft');
        expect(req.modelPath).toBe('alibaba/wan-3.0/text-to-video');
        expect(req.body).toMatchObject({ duration: 2, resolution: '480p', aspect_ratio: '9:16', generate_audio: true });
        expect(req.generatedSeconds).toBe(2);
    });

    it('uses reference-to-video with at most 10 images when refs apply', () => {
        const products = Array.from({ length: 12 }, (_, i) => `https://cdn.example.com/p${i}.png`);
        const req = buildShotRequest(shot({ usesProductImage: true, durationSeconds: 6 }), list, { presenterImageUrl: 'https://cdn.example.com/presenter.png', productImageUrls: products }, config, 'final');
        expect(req.modelPath).toBe('alibaba/wan-3.0/reference-to-video');
        expect(req.body.image_urls).toHaveLength(10);
        expect((req.body.image_urls as string[])[0]).toContain('presenter');
        expect(req.body).toMatchObject({ duration: 6, resolution: '1080p' });
    });
});

describe('overlayText', () => {
    it('keeps literal overlays and drops caption directions or transcripts', async () => {
        const { overlayText } = await import('../src/render/stitch.js');
        expect(overlayText('  PUBLIC BEEF ')).toBe('PUBLIC BEEF');
        expect(overlayText('Word-by-word auto-captions in sync with dialogue: honestly / I am')).toBe('');
        expect(overlayText('Word-by-word captions bottom-center: hi')).toBe('');
        expect(overlayText('x'.repeat(121))).toBe('');
    });
});

describe('priceFromDescription', () => {
    it('reads the per-second price for the request resolution from Wan 3.0 estimate text', async () => {
        const { priceFromDescription } = await import('../src/render/higgsfield.js');
        const text = 'Priced per generated second by resolution: 480p $0.05, 720p $0.10, or 1080p $0.20. Rates shown are before any applicable customer discount.';
        expect(priceFromDescription(text, { resolution: '1080p', duration: 6 })).toBe(0.2);
        expect(priceFromDescription('Priced per total video second: 480p $0.05/s, 720p $0.10/s, 1080p $0.20/s.', { resolution: '480p', duration: 3 })).toBe(0.05);
        expect(priceFromDescription(text, { duration: 6 })).toBeNull();
    });
});

describe('per-shot delivery', () => {
    const loud = { presenter: { description: 'man in his 20s', voice: 'screaming theatrically' } } as ShotList;
    it("uses the presenter's default voice when the shot has no delivery", () => {
        expect(buildShotPrompt(shot({}), loud, true)).toContain('says to camera, screaming theatrically:');
    });
    it("replaces the default voice with the shot's own delivery", () => {
        const prompt = buildShotPrompt(shot({ delivery: 'calm, deadpan, quiet' }), loud, true);
        expect(prompt).toContain('In this shot the presenter is calm, deadpan, quiet.');
        expect(prompt).toContain('says to camera, calm, deadpan, quiet:');
        expect(prompt).not.toContain('screaming');
    });
    it('keeps old shot lists without the field unchanged', () => {
        const { delivery: _d, ...old } = shot({});
        expect(buildShotPrompt(old as PlannedShot, loud, true)).toBe(buildShotPrompt(shot({}), loud, true));
    });
});

