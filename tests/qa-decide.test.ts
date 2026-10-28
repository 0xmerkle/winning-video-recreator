import { describe, expect, it } from 'vitest';

import { parseRanges, shotSpans } from '../src/qa/checks.js';
import { decide, visionResults } from '../src/stages/qa.js';
import type { VisionReview } from '../src/qa/vision.js';

const review = (over: Partial<VisionReview['shots'][number]>[]): VisionReview => ({
    formatMatch: { verdict: 'pass', evidence: '' },
    appShown: { verdict: 'fail', evidence: 'blank phone' },
    presenterConsistency: { verdict: 'pass', evidence: '' },
    shots: over.map((o, i) => ({ index: i + 1, followsPlan: 'pass', moodMatches: 'pass', textPlacement: 'pass', artifacts: [], artifactSeverity: 'none', evidence: '', regenerate: false, fixHint: '', ...o })),
    summary: 's',
});

describe('qa decision', () => {
    it('maps shots onto the timeline', () => {
        expect(shotSpans([{ index: 1, durationSeconds: 15 }, { index: 2, durationSeconds: 2.5 }])).toEqual([{ index: 1, start: 0, end: 15 }, { index: 2, start: 15, end: 17.5 }]);
    });
    it('parses ffmpeg detect output', () => {
        expect(parseRanges('black_start:1.2 black_end:1.8 black_duration:0.6', 'black')).toEqual([[1.2, 1.8]]);
        expect(parseRanges('freeze_start: 3\nfreeze_duration: 2\nfreeze_end: 5', 'freeze')).toEqual([[3, 5]]);
    });
    it('fails on a mood fail and lists that shot to regenerate', () => {
        const r = review([{}, { moodMatches: 'fail', regenerate: true, fixHint: 'calm face', evidence: 'screaming' }]);
        const checks = visionResults(r, true);
        expect(checks.find((c) => c.id === 'mood')?.verdict).toBe('fail');
        const d = decide(checks, r);
        expect(d.outcome).toBe('fail');
        expect(d.regenerate).toEqual([{ shot: 2, reasons: ['mood', 'vision review'], fixHint: 'calm face' }]);
    });
    it('skips app-shown for products that are not apps', () => {
        expect(visionResults(review([{}]), false).find((c) => c.id === 'app-shown')?.verdict).toBe('skip');
    });
    it('passes with warnings only', () => {
        const r = { ...review([{ textPlacement: 'warn' }]), appShown: { verdict: 'pass' as const, evidence: '' } };
        expect(decide(visionResults(r, true), r).outcome).toBe('pass');
    });
    it('fails artifacts only on serious defects, not on shots regenerated for other reasons', () => {
        const minor = review([{ artifacts: ['slight smear'], artifactSeverity: 'minor', regenerate: true }]);
        expect(visionResults(minor, true).find((c) => c.id === 'ai-artifacts')?.verdict).toBe('warn');
        const serious = review([{ artifacts: ['six fingers'], artifactSeverity: 'serious' }]);
        expect(visionResults(serious, true).find((c) => c.id === 'ai-artifacts')?.verdict).toBe('fail');
    });
});

describe('speech line check', async () => {
    const { checkLine } = await import('../src/qa/speech.js');
    const w = (word: string, start: number, end: number) => ({ word, start, end });
    it('passes a complete line and reports the tail and extra sounds', () => {
        const words = [w('Aaaaaaaa!', 2.3, 2.7), w('Shared', 2.9, 3.2), w('the', 3.2, 3.4), w('link,', 3.4, 3.6), w('friends', 3.8, 4.0), w('can', 4.0, 4.1), w('open', 4.1, 4.3), w('it', 4.3, 4.4), w('without', 4.4, 4.6), w('the', 4.6, 4.8), w('app.', 4.8, 5.0)];
        const r = checkLine('Shared the link. Friends can open it without the app.', words, 5.04);
        expect(r.complete).toBe(true);
        expect(r.tailSeconds).toBe(0.04);
        expect(r.extra).toEqual(['Aaaaaaaa!']);
    });
    it('fails a line that was cut off', () => {
        expect(checkLine('Shared the link. Friends can open it without the app.', [w('Shared', 1, 1.3), w('the', 1.3, 1.5)], 2.5).complete).toBe(false);
    });
});
