import { describe, expect, it } from 'vitest';

import { OVERLAY_CENTER, overlayLook } from '../src/render/cards.js';
import { parseConfig } from '../src/config.js';

describe('overlay position', () => {
    it('follows the text style on auto', () => {
        expect(overlayLook('white bold text, center of frame').position).toBe('middle');
        expect(overlayLook('captions in the lower third').position).toBe('bottom');
        expect(overlayLook('white outline text').position).toBe('top');
    });
    it('lets the config override the style description', () => {
        expect(overlayLook('white bold text, center of frame', 'top')).toEqual({ style: 'outline', position: 'top' });
        expect(overlayLook('black text on a white box', 'top').style).toBe('box');
    });
    it('puts "top" above where faces usually are', () => {
        expect(OVERLAY_CENTER.top).toBeLessThan(0.15);
    });
    it('defaults to auto', () => {
        expect(parseConfig({ links: ['https://www.tiktok.com/@a/video/1'], product: { name: 'x', description: 'y' } }).render.overlayPosition).toBe('auto');
    });
});

describe('text safe area', async () => {
    const { outsideSafeArea } = await import('../src/qa/checks.js');
    it('allows wide text in the top band (no buttons up there)', () => {
        expect(outsideSafeArea({ top: 0.09, bottom: 0.16, left: 0.11, right: 0.89 })).toBe(false);
    });
    it('flags text running under the right-side buttons lower down', () => {
        expect(outsideSafeArea({ top: 0.5, bottom: 0.6, left: 0.11, right: 0.92 })).toBe(true);
    });
    it('flags text in the bottom caption zone or off the top', () => {
        expect(outsideSafeArea({ top: 0.7, bottom: 0.82, left: 0.2, right: 0.8 })).toBe(true);
        expect(outsideSafeArea({ top: 0.02, bottom: 0.1, left: 0.2, right: 0.8 })).toBe(true);
    });
});
