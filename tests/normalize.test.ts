import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { assertAllowedReference } from '../src/stages/render.js';
import { parseVtt, vttToTranscript } from '../src/analyzers/transcript.js';
import { normalizeInstagram } from '../src/sources/instagram.js';
import { normalizeTikTok } from '../src/sources/tiktok.js';

describe('normalizers', () => {
    it('maps TikTok fields and prefers the Apify-stored MP4', () => {
        const v = normalizeTikTok(
            {
                id: '1',
                text: 'hi',
                playCount: 100,
                diggCount: 10,
                commentCount: 2,
                shareCount: 3,
                collectCount: 4,
                authorMeta: { name: 'brand', fans: 1000 },
                mediaUrls: ['https://api.apify.com/v2/key-value-stores/x/records/video.mp4'],
                videoMeta: { duration: 12, downloadAddr: 'https://cdn/x', subtitleLinks: [{ language: 'spa-ES', downloadLink: 'https://s/es' }, { language: 'eng-US', downloadLink: 'https://s/en' }] },
                isAd: true,
            },
            'fallback',
        );
        expect(v).toMatchObject({ id: 'tiktok:1', handle: 'brand', views: 100, likes: 10, comments: 2, shares: 3, saves: 4, followers: 1000, isPaid: true, durationSeconds: 12 });
        expect(v?.videoUrl).toContain('api.apify.com');
        expect(v?.subtitleUrls[0]?.language).toBe('eng-US');
        expect(normalizeTikTok({ id: '2', isSlideshow: true }, 'x')).toBeNull();
    });

    it('maps IG reels: plays as views, unknown shares as null, hidden likes clamp to 0', () => {
        const v = normalizeInstagram({ id: '9', type: 'Video', shortCode: 'abc', ownerUsername: 'brand', videoPlayCount: 5000, likesCount: -1, commentsCount: 7, videoUrl: 'https://cdn/v.mp4' }, 'x', 2000);
        expect(v).toMatchObject({ id: 'instagram:9', views: 5000, likes: 0, comments: 7, shares: null, followers: 2000, url: 'https://www.instagram.com/reel/abc/' });
        expect(normalizeInstagram({ id: '8', type: 'Image' }, 'x')).toBeNull();
        expect(normalizeInstagram({ error: 'not_found' }, 'x')).toBeNull();
    });
});

describe('vtt', () => {
    it('parses cues, strips tags and merges rolling duplicates', () => {
        const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.500\n<c>Hello</c> there\n\n00:00:01.500 --> 00:00:02.000\nHello there\n\n00:00:02.000 --> 00:00:04.250 align:start\nSecond line\n';
        const cues = parseVtt(vtt);
        expect(cues).toEqual([
            { start: 0, end: 2, text: 'Hello there' },
            { start: 2, end: 4.25, text: 'Second line' },
        ]);
        expect(vttToTranscript(vtt)).toBe('[00:00.0] Hello there\n[00:02.0] Second line');
    });
});

describe('config', () => {
    it('fills nested defaults', () => {
        const c = parseConfig({ accounts: [{ platform: 'tiktok', handle: '@brand' }], product: { name: 'X', description: 'Y' } });
        expect(c.accounts[0]?.handle).toBe('brand');
        expect(c.render.mode).toBe('mock');
        expect(c.render.aspectRatio).toBe('9:16');
        expect(c.ranking.weights.outlier).toBe(2.5);
        expect(c.claude.model).toBe('anthropic/claude-opus-5.5');
    });
    it('rejects bad input with a readable message', () => {
        expect(() => parseConfig({ accounts: [] })).toThrow(/product/);
        expect(() => parseConfig({ accounts: [], product: { name: 'X', description: 'Y' } })).toThrow(/at least one account or link/);
    });
    it('accepts links instead of accounts, as strings or objects', () => {
        const c = parseConfig({ links: ['https://www.tiktok.com/@a/video/1', { url: 'https://www.instagram.com/reel/Abc/', note: 'hook is the reason' }], product: { name: 'X', description: 'Y' } });
        expect(c.accounts).toEqual([]);
        expect(c.links).toEqual([
            { url: 'https://www.tiktok.com/@a/video/1', note: '' },
            { url: 'https://www.instagram.com/reel/Abc/', note: 'hook is the reason' },
        ]);
    });
    it('rejects duplicate screen recording ids', () => {
        const rec = { id: 'log-set', path: 'a.mp4', description: 'logging a set' };
        expect(() => parseConfig({ links: ['https://www.tiktok.com/@a/video/1'], product: { name: 'X', description: 'Y', screenRecordings: [rec, rec] } })).toThrow(/unique/);
    });
});

describe('reference guard', () => {
    it('rejects source-platform media and pipeline artifacts, allows product images', () => {
        const runDir = '/tmp/project/runs/r1';
        expect(() => assertAllowedReference('https://p16-sign.tiktokcdn-us.com/a.jpg', runDir)).toThrow();
        expect(() => assertAllowedReference('https://scontent.cdninstagram.com/a.jpg', runDir)).toThrow();
        expect(() => assertAllowedReference('/tmp/project/runs/r1/videos/x/frames/hook-000.jpg', runDir)).toThrow();
        expect(() => assertAllowedReference('/tmp/project/runs/r0/download/x.mp4', runDir)).toThrow();
        expect(() => assertAllowedReference('https://example.com/packshot.jpg', runDir)).not.toThrow();
        expect(() => assertAllowedReference('/tmp/project/assets/packshot.png', runDir)).not.toThrow();
    });
});
