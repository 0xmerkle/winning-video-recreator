import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { stubAnalyzer } from '../src/analyzers/stub.js';
import { parseConfig } from '../src/config.js';
import { probe } from '../src/lib/ffmpeg.js';
import { silentLogger } from '../src/lib/log.js';
import { buildRecreatePrompt } from '../src/recreate/prompt.js';
import type { PlannedShot } from '../src/recreate/schema.js';
import { stubShotList } from '../src/recreate/stub.js';
import { applyRecordings, assertOwnFootage, usableRecordings } from '../src/render/screens.js';
import { createRun, readJson, writeJson } from '../src/run.js';
import { recreateStage } from '../src/stages/recreate.js';
import { type RenderManifest, renderStage } from '../src/stages/render.js';
import type { RankedVideo } from '../src/types.js';

let dir = '';
let recording = '';

beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wvr-screens-'));
    recording = join(dir, 'log-set.mp4');
    // An iPhone-shaped screen recording (taller than 9:16) with a sound we expect to be muted.
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=392x850:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=6', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', recording]);
});

const product = (path: string, startSeconds = 0) => ({
    name: 'tenk', type: 'app', description: 'workout tracker', keyBenefits: ['log a set in two taps', 'seasons'], cta: 'Link in bio',
    screenRecordings: [{ id: 'log-set', path, description: 'logging a bench press set in two taps', startSeconds }],
});

describe('screen recordings', () => {
    it('only accepts local files outside runs/', () => {
        expect(() => assertOwnFootage('https://example.com/a.mp4')).toThrow(/local files/);
        expect(() => assertOwnFootage(join(dir, 'runs', 'r1', 'download', 'x.mp4'), join(dir, 'runs'))).toThrow(/runs\//);
        expect(() => assertOwnFootage(recording, join(dir, 'runs'))).not.toThrow();
    });

    it('skips missing files and measures usable seconds after the start offset', async () => {
        const config = parseConfig({ links: ['https://www.tiktok.com/@a/video/1'], product: { ...product(recording, 2), screenRecordings: [...product(recording, 2).screenRecordings, { id: 'gone', path: join(dir, 'missing.mp4'), description: 'x' }] } });
        const usable = await usableRecordings(config.product, silentLogger);
        expect(usable.map((r) => r.id)).toEqual(['log-set']);
        expect(usable[0]?.seconds).toBeCloseTo(4, 0);
    });

    it('drops unknown ids and caps screen shots to their recording', () => {
        const base = { index: 1, sourceShotIndex: 1, beat: 'demo', durationSeconds: 9, framing: '', camera: '', setting: '', subject: 'SCREEN', action: '', visualPrompt: 'phone screen', onScreenText: '', voiceoverLine: '', transition: '', usesProductImage: true, usesPresenter: true, delivery: '' };
        const shots: PlannedShot[] = [{ ...base, screenRecording: 'log-set' }, { ...base, index: 2, screenRecording: 'nope' }];
        const out = applyRecordings(shots, [{ id: 'log-set', path: recording, description: '', startSeconds: 0, seconds: 6 }]);
        expect(out[0]).toMatchObject({ screenRecording: 'log-set', durationSeconds: 6, usesPresenter: false, usesProductImage: false });
        expect(out[1]?.screenRecording).toBe('');
    });

    it('lists recordings for the writer without leaking file paths', () => {
        const config = parseConfig({ links: ['https://www.tiktok.com/@a/video/1'], product: product(recording) });
        const breakdown = { durationSeconds: 10 } as Parameters<typeof buildRecreatePrompt>[0];
        const prompt = buildRecreatePrompt(breakdown, config.product, 6, { recordings: [{ id: 'log-set', description: 'logging a set', seconds: 6 }], note: 'fake argument hook' });
        expect(prompt).toContain('- log-set (6.0s usable): logging a set');
        expect(prompt).toContain('fake argument hook');
        expect(prompt).not.toContain(recording);
    });

    it('uses the real recording in a mock render instead of a placeholder, muted and trimmed', async () => {
        const config = parseConfig({ name: 'screens', links: ['https://www.tiktok.com/@a/video/1'], product: product(recording, 1), render: { mode: 'mock' } });
        const ctx = await createRun(config, { root: join(dir, 'runs'), log: silentLogger });
        const ranked: RankedVideo = {
            rank: 1, score: 90,
            video: {
                id: 'tiktok:1', platform: 'tiktok', nativeId: '1', handle: 'acct', url: 'https://www.tiktok.com/@acct/video/1', caption: 'POV', hashtags: [], postedAt: null, durationSeconds: 15, width: 1080, height: 1920,
                views: 1000, likes: 100, comments: 10, shares: 5, saves: null, followers: 1000, videoUrl: null, coverUrl: null, subtitleUrls: [], transcript: null, isPinned: false, isPaid: false, hasShopProduct: false, music: null,
            },
            signals: { views: 1000, likes: 100, comments: 10, shares: 5, likeCommentRatio: 10, shareCommentRatio: 0.5, engagementRate: 0.1, engagementBasis: 'followers', accountMedianViews: 500, outlierScore: 2 },
            components: {},
        };
        await writeJson(ctx, 'rank/selected.json', [ranked]);
        const stored = await stubAnalyzer.analyze(ctx, { ranked, videoPath: null, transcript: null, workDir: ctx.dir });
        await writeJson(ctx, 'videos/tiktok_1/breakdown.json', stored);
        // The stub writer (no OpenRouter key in tests) routes the app's product shots to the recording.
        delete process.env.OPENROUTER_API_KEY;
        await recreateStage(ctx);
        const { shotList } = await readJson<{ shotList: ReturnType<typeof stubShotList> }>(ctx, 'videos/tiktok_1/shotlist.json');
        const screenShots = shotList.shots.filter((s) => s.screenRecording === 'log-set');
        expect(screenShots.length).toBeGreaterThan(0);
        expect(screenShots.every((s) => s.durationSeconds <= 5.01)).toBe(true);

        const [manifest] = await renderStage(ctx, { stateRoot: join(dir, 'state') });
        const shots = (manifest as RenderManifest).shots;
        expect(shots.filter((s) => s.status === 'screen').map((s) => s.clip)).toEqual(screenShots.map(() => recording));
        expect((manifest as RenderManifest).requests?.length).toBe(shotList.shots.length - screenShots.length);
        const final = join(ctx.dir, 'videos/tiktok_1/final.mp4');
        expect(existsSync(final)).toBe(true);
        const info = await probe(final);
        expect(info.width).toBe(720);
        expect(info.height).toBe(1280);
        expect(info.durationSeconds).toBeCloseTo(shotList.shots.reduce((t, s) => t + s.durationSeconds, 0), 0);
    }, 120_000);
});
