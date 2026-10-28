import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubAnalyzer } from '../src/analyzers/stub.js';
import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import type { ShotList } from '../src/recreate/schema.js';
import { stubShotList } from '../src/recreate/stub.js';
import { buildShotPrompt, buildShotRequest } from '../src/render/models.js';
import { createRun, readCosts, readJson, writeJson } from '../src/run.js';
import { applyFixes, type FixedShotList, fixStage, renderFixMarkdown, shotEvidence } from '../src/stages/fix.js';
import type { QaReport } from '../src/stages/qa.js';
import type { RankedVideo } from '../src/types.js';

afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
});

const ranked: RankedVideo = {
    rank: 1,
    score: 90,
    video: {
        id: 'tiktok:1', platform: 'tiktok', nativeId: '1', handle: 'acct', url: 'https://www.tiktok.com/@acct/video/1', caption: 'c',
        hashtags: [], postedAt: null, durationSeconds: 15, width: 1080, height: 1920, views: 1000, likes: 100, comments: 10, shares: 5, saves: null,
        followers: 1000, videoUrl: null, coverUrl: null, subtitleUrls: [], transcript: null, isPinned: false, isPaid: false, hasShopProduct: false, music: null,
    },
    signals: { views: 1000, likes: 100, comments: 10, shares: 5, likeCommentRatio: 10, shareCommentRatio: 0.5, engagementRate: 0.1, engagementBasis: 'followers', accountMedianViews: 500, outlierScore: 2 },
    components: {},
};

/** A QA report shaped like tv-test01's: shot 3 flagged by the vision review, with an unplanned scream and the wrong mood. */
const qaReport = (createdAt = '2026-10-25T19:52:46.816Z'): QaReport => ({
    videoId: 'tiktok:1', label: 'draft', video: 'final.mp4', outcome: 'fail', model: 'm', summary: 's', createdAt,
    checks: [
        { id: 'unplanned-voice', criterion: 'plan', verdict: 'warn', detail: 'voiced but not in the line: shot 3: "Aaaah!"', shots: [3] },
        { id: 'app-shown', criterion: 'app', verdict: 'fail', detail: 'No legible app UI anywhere.' },
        { id: 'plan-fidelity', criterion: 'plan', verdict: 'warn', detail: 'shot 2 (warn): no line planned | shot 3 (warn): he is laughing, not deadpan', shots: [2, 3] },
        { id: 'mood', criterion: 'plan', verdict: 'warn', detail: 'shot 2 (warn): no line planned | shot 3 (warn): he is laughing, not deadpan', shots: [2, 3] },
        { id: 'ai-artifacts', criterion: 'artifacts', verdict: 'pass', detail: 'none seen', shots: [] },
    ],
    regenerate: [{ shot: 3, reasons: ['vision review'], fixHint: 'Presenter deadpan shrugging, friend clearly visible.' }],
});

const reply = {
    shots: [{ index: 3, visualPrompt: 'Calm deadpan man shrugs at the camera. No screaming, no laughing.', action: 'He shrugs, deadpan.', delivery: 'calm, deadpan, quiet, no screaming', why: 'Set a calm delivery so the default scream voice is not used.' }],
};

function stubOpenRouter(content: unknown) {
    const calls: { body: Record<string, unknown> }[] = [];
    process.env.OPENROUTER_API_KEY = 'test-key';
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        calls.push({ body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ model: 'anthropic/claude-sonnet-5.5', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.02 } }), { status: 200 });
    });
    return calls;
}

async function setup() {
    const config = parseConfig({
        name: 'fix', accounts: [{ platform: 'tiktok', handle: 'acct' }],
        product: { name: 'tenk', type: 'app', description: 'workout tracker', keyBenefits: ['log in two taps'], cta: 'Link in bio' },
        render: { mode: 'draft', provider: 'sume', model: 'wan-3.0', draftResolution: '480p', presenterReference: false, generateAudio: true, voiceover: 'model-audio' },
    });
    const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-fix-')), log: silentLogger });
    await writeJson(ctx, 'rank/selected.json', [ranked]);
    const { breakdown } = await stubAnalyzer.analyze(ctx, { ranked, videoPath: null, transcript: null, workDir: ctx.dir });
    await writeJson(ctx, 'videos/tiktok_1/breakdown.json', { breakdown });
    const shotList: ShotList = stubShotList(breakdown, config.product, 3);
    shotList.presenter.voice = 'only exaggerated grunts and a theatrical scream';
    shotList.shots = shotList.shots.map((s, i) => ({ ...s, index: i + 1, durationSeconds: 5, voiceoverLine: i === 2 ? 'Shared the link with my friends.' : '', delivery: '', ...(i === 2 ? { usesPresenter: true, screenRecording: '' } : {}) }));
    await writeJson(ctx, 'videos/tiktok_1/shotlist.json', { videoId: 'tiktok:1', writer: 'claude', model: 'm', createdAt: '', shotList });
    await writeJson(ctx, 'videos/tiktok_1/qa/draft/qa.json', qaReport());
    return { ctx, config, shotList };
}

describe('fix stage', () => {
    it('collects only the flagged shot\'s QA evidence, once per finding', () => {
        const ev = shotEvidence(qaReport(), 3);
        expect(ev[0]).toBe('QA fix hint: Presenter deadpan shrugging, friend clearly visible.');
        expect(ev).toContain('unplanned-voice (warn): voiced but not in the line: shot 3: "Aaaah!"');
        expect(ev).toContain('plan-fidelity (warn), mood (warn): shot 3 (warn): he is laughing, not deadpan');
        expect(ev.join(' ')).not.toContain('no line planned');
    });

    it('rewrites only the flagged shot, keeps the rest identical, backs up, and prices just that shot', async () => {
        const { ctx, config, shotList } = await setup();
        const before = readFileSync(join(ctx.dir, 'videos/tiktok_1/shotlist.json'), 'utf8');
        const calls = stubOpenRouter(reply);

        const [result] = await fixStage(ctx, { mode: 'draft' });

        expect(calls).toHaveLength(1);
        const prompt = JSON.stringify(calls[0]?.body.messages);
        expect(prompt).toContain('Aaaah!');
        expect(prompt).toContain('app-shown');
        const after = await readJson<FixedShotList>(ctx, 'videos/tiktok_1/shotlist.json');
        expect(after.shotList.presenter).toEqual(shotList.presenter);
        expect(after.shotList.script).toBe(shotList.script);
        for (const i of [0, 1]) expect(JSON.stringify(after.shotList.shots[i])).toBe(JSON.stringify(shotList.shots[i]));
        const s3 = after.shotList.shots[2];
        expect(s3?.delivery).toBe('calm, deadpan, quiet, no screaming');
        expect(s3?.voiceoverLine).toBe(shotList.shots[2]?.voiceoverLine);
        expect(s3?.durationSeconds).toBe(5);
        expect(s3?.onScreenText).toBe(shotList.shots[2]?.onScreenText);

        // Unflagged shots send the exact same render request, so their clips are reused; shot 3's prompt drops the scream voice.
        const refs = { presenterImageUrl: null, productImageUrls: [] };
        for (const i of [0, 1]) expect(buildShotRequest(after.shotList.shots[i]!, after.shotList, refs, config, 'draft')).toEqual(buildShotRequest(shotList.shots[i]!, shotList, refs, config, 'draft'));
        expect(buildShotPrompt(s3!, after.shotList, true)).not.toContain('scream voice');
        expect(buildShotPrompt(s3!, after.shotList, true)).toContain('says to camera, calm, deadpan, quiet, no screaming:');

        expect(result?.backup).toMatch(/^videos\/tiktok_1\/shotlist\.before-fix-\d{8}T\d{6}Z\.json$/);
        expect(readFileSync(join(ctx.dir, result!.backup!), 'utf8')).toBe(before);
        expect(after.fixes?.[0]).toMatchObject({ shots: [3], mode: 'draft', qaCreatedAt: '2026-10-25T19:52:46.816Z' });
        // 5s of Wan 3.0 at 480p ($0.05/s).
        expect(result?.estimatedUsd).toBe(0.25);
        expect(result?.spentUsd).toBe(0.02);
        expect(result?.changes[0]?.before.delivery).toBe('');
        expect(result?.note).toContain('shot(s) 1, 2 reuse their clips');
        expect(renderFixMarkdown(result!)).toContain('## Shot 3');
        expect((await readJson(ctx, 'videos/tiktok_1/fix-draft.json'))).toEqual(result);
        expect((await readCosts(ctx)).some((c) => c.item.startsWith('fix tiktok:1 shots 3'))).toBe(true);
        expect(readFileSync(join(ctx.dir, 'videos/tiktok_1/script.md'), 'utf8')).toContain('Delivery: calm, deadpan, quiet, no screaming');
    });

    it('refuses to fix twice from the same QA, without calling Claude', async () => {
        const { ctx } = await setup();
        stubOpenRouter(reply);
        await fixStage(ctx, { mode: 'draft' });
        const calls = stubOpenRouter(reply);
        const [again] = await fixStage(ctx, { mode: 'draft' });
        expect(calls).toHaveLength(0);
        expect(again?.changes).toEqual([]);
        expect(again?.note).toContain('Already fixed shot(s) 3');
        // A new QA run (after a re-render) unlocks it.
        await writeJson(ctx, 'videos/tiktok_1/qa/draft/qa.json', qaReport('2026-10-26T00:00:00.000Z'));
        const [third] = await fixStage(ctx, { mode: 'draft' });
        expect(third?.changes).toHaveLength(1);
    });

    it('does nothing when QA flagged no shots, and needs a QA report', async () => {
        const { ctx } = await setup();
        const calls = stubOpenRouter(reply);
        await writeJson(ctx, 'videos/tiktok_1/qa/draft/qa.json', { ...qaReport(), outcome: 'pass', regenerate: [] });
        const [r] = await fixStage(ctx, { mode: 'draft' });
        expect(r?.changes).toEqual([]);
        expect(calls).toHaveLength(0);
        await expect(fixStage(ctx, { mode: 'final' })).rejects.toThrow(/No QA report/);
    });

    it('rejects a reply that skips a flagged shot', () => {
        const list = { shots: [{ index: 1 }, { index: 2 }] } as unknown as ShotList;
        expect(() => applyFixes(list, [1, 2], { shots: [{ index: 1, visualPrompt: 'v', action: 'a', delivery: 'd', why: 'w' }] })).toThrow(/missing shot\(s\) 2/);
    });
});
