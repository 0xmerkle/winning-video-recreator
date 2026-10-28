import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { buildShotRequest } from '../src/render/models.js';
import type { PlannedShot, ShotList } from '../src/recreate/schema.js';

const config = parseConfig({
    name: 'wan',
    accounts: [{ platform: 'tiktok', handle: 'acct' }],
    product: { name: 'Fluentli', description: 'language app', keyBenefits: ['5 minute sessions'], cta: 'Link in bio' },
    render: { provider: 'higgsfield', resolution: '480p' },
});

const shot = (over: Partial<PlannedShot>): PlannedShot => ({
    index: 1, sourceShotIndex: 1, beat: 'hook', durationSeconds: 1.5, framing: 'close-up', camera: 'handheld', setting: 'kitchen', subject: 'PRESENTER',
    action: 'talks', visualPrompt: 'A presenter talks to camera.', onScreenText: '', voiceoverLine: 'Wait, this works?', transition: 'hard cut',
    firstFrame: '', lastFrame: '', usesProductImage: false, usesPresenter: true, inFrame: [], speaker: '', talksToCamera: true, ...over,
});

const list = { presenter: { description: 'woman in her 20s, denim jacket', voice: 'upbeat' } } as ShotList;

describe('Wan 3.0 adapter', () => {
    it('is the default model and keeps short shots short (2s minimum)', () => {
        expect(config.render.model).toBe('wan-3.0');
        const req = buildShotRequest(shot({}), list, { presenterImageUrl: null, castImageUrls: {}, productImageUrls: [] }, config);
        expect(req.modelPath).toBe('alibaba/wan-3.0/text-to-video');
        expect(req.body).toMatchObject({ duration: 2, resolution: '480p', aspect_ratio: '9:16', generate_audio: true });
        expect(req.generatedSeconds).toBe(2);
    });

    it('uses reference-to-video with at most 10 images when refs apply', () => {
        const products = Array.from({ length: 12 }, (_, i) => `https://cdn.example.com/p${i}.png`);
        const req = buildShotRequest(shot({ usesProductImage: true, durationSeconds: 6 }), list, { presenterImageUrl: 'https://cdn.example.com/presenter.png', castImageUrls: {}, productImageUrls: products }, config);
        expect(req.modelPath).toBe('alibaba/wan-3.0/reference-to-video');
        expect(req.body.image_urls).toHaveLength(10);
        expect((req.body.image_urls as string[])[0]).toContain('presenter');
        expect(req.body).toMatchObject({ duration: 6, resolution: '480p' });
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

describe('Sume requests and realism prompts', () => {
    const sume = parseConfig({
        name: 'sume',
        accounts: [{ platform: 'tiktok', handle: 'acct' }],
        product: { name: 'Fizz', description: 'drink' },
        render: { model: 'seedance-2.5', resolution: '480p' },
    });
    const castList = {
        presenter: { description: 'three friends', voice: 'conversational' },
        cast: [
            { name: 'Maya', tag: 'woman in sage sweatshirt', look: 'woman about 23, curly hair, sage sweatshirt', demeanor: 'dry, quiet' },
            { name: 'Tess', tag: 'woman in lilac tee', look: 'woman about 25, auburn ponytail, lilac tee', demeanor: 'laughs easily' },
        ],
        set: 'a lived-in living room with phones and cups on a wooden table',
    } as ShotList;

    it('defaults to Sume and sends one request with the model id, references and duration floor', () => {
        expect(sume.render.provider).toBe('sume');
        const req = buildShotRequest(
            shot({ durationSeconds: 3, inFrame: ['Maya'], speaker: 'Maya', talksToCamera: false, usesProductImage: true }),
            castList,
            { presenterImageUrl: null, castImageUrls: { Maya: 'https://media.sume.com/maya.png', Tess: 'https://media.sume.com/tess.png' }, productImageUrls: ['https://media.sume.com/can.jpg'] },
            sume,
        );
        expect(req.modelPath).toBe('sume/seedance-2.5');
        expect(req.body).toMatchObject({ model: 'seedance-2.5', duration: 4, resolution: '480p', aspect_ratio: '9:16' });
        // Only the person in frame plus the product, never the whole cast.
        expect(req.body.reference_image_urls).toEqual(['https://media.sume.com/maya.png', 'https://media.sume.com/can.jpg']);
    });

    it('describes only who is in frame, attributes dialogue to the speaker, and never says "to camera" in a skit', () => {
        const req = buildShotRequest(
            shot({ inFrame: ['Maya'], speaker: 'Maya', talksToCamera: false, voiceoverLine: 'Zero sugar, who is counting' }),
            castList,
            { presenterImageUrl: null, castImageUrls: {}, productImageUrls: [] },
            sume,
        );
        const prompt = String(req.body.prompt);
        expect(prompt).toContain('In frame: Maya, woman about 23');
        expect(prompt).not.toContain('Tess');
        expect(prompt).toContain('Maya says to the others, not to the camera');
        expect(prompt).toContain('Location: a lived-in living room');
        expect(prompt).toContain('Nobody mugs for the camera');
    });
});

describe('planTake', () => {
    const list = (durations: number[]) => ({ shots: durations.map((d, i) => ({ index: i + 1, durationSeconds: d, transition: 'pan' })) }) as unknown as ShotList;

    it('tightens a video up to 25% over the model limit into one take instead of adding a seam', async () => {
        const { planTake } = await import('../src/render/take.js');
        const plan = planTake(list([3, 5, 4, 5, 4, 3, 3, 6]), 'wan-3.0'); // 33s
        expect(plan.segments.length).toBe(1);
        expect(plan.segments[0]?.duration).toBe(30);
        expect(plan.timeline.at(-1)?.end).toBeCloseTo(30, 5);
    });

    it('splits longer videos at shot boundaries into balanced takes', async () => {
        const { planTake } = await import('../src/render/take.js');
        const plan = planTake(list([10, 10, 10, 10, 10]), 'wan-3.0'); // 50s
        expect(plan.segments.map((s) => s.duration)).toEqual([30, 20]);
        const plan2 = planTake(list([8, 8, 8, 8, 8, 8, 8, 8]), 'seedance-2.5'); // 64s
        expect(plan2.segments.length).toBe(3);
        expect(plan2.segments.every((s) => s.duration <= 30 && s.duration >= 16)).toBe(true);
    });

    it('shifts and scales relative beats onto the take timeline', async () => {
        const { shiftBeats } = await import('../src/render/take.js');
        expect(shiftBeats('0-1.5s: spins. 1.5-3s: laughs', 10, 2)).toBe('10-13s: spins. 13-16s: laughs');
    });
});
