import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createRun, writeJson } from '../src/run.js';
import { rankStage } from '../src/stages/rank.js';
import { markRecreated } from '../src/state.js';
import type { Video } from '../src/types.js';

const video = (n: number, views: number): Video => ({
    id: `tiktok:${n}`, platform: 'tiktok', nativeId: String(n), handle: 'acct', url: `https://www.tiktok.com/@acct/video/${n}`, caption: `video ${n}`,
    hashtags: [], postedAt: new Date().toISOString(), durationSeconds: 20, width: 1080, height: 1920, views, likes: views / 10, comments: views / 100, shares: views / 200, saves: null,
    followers: 100_000, videoUrl: `https://example.com/${n}.mp4`, coverUrl: null, subtitleUrls: [], transcript: null, isPinned: false, isPaid: false, hasShopProduct: false, music: null,
});

// One account: a big outlier (#1), a smaller one (#2), and eight ordinary videos around 10K views.
const videos = [video(1, 500_000), video(2, 60_000), ...Array.from({ length: 8 }, (_, i) => video(10 + i, 9_000 + i * 500))];

async function setup(ranking: Record<string, unknown>) {
    const config = parseConfig({ name: 'sel', accounts: [{ platform: 'tiktok', handle: 'acct' }], product: { name: 'Fizz', description: 'drink' }, topN: 2, ranking });
    const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-sel-')), log: silentLogger });
    await writeJson(ctx, 'scrape/videos.json', videos);
    return { ctx, stateRoot: await mkdtemp(join(tmpdir(), 'wvr-state-')) };
}

describe('selection across runs', () => {
    it('skips videos already recreated for the same product in another run', async () => {
        const { ctx, stateRoot } = await setup({});
        await markRecreated({ videoId: 'tiktok:1', product: 'Fizz', runId: 'older-run', mode: 'draft', final: 'x.mp4' }, stateRoot);
        const { selected, excluded } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).not.toContain('tiktok:1');
        expect(selected[0]?.video.id).toBe('tiktok:2');
        expect(excluded.find((e) => e.id === 'tiktok:1')?.reason).toContain('already recreated');
    });

    it('still selects it for a different product, and never excludes its own run', async () => {
        const { ctx, stateRoot } = await setup({});
        await markRecreated({ videoId: 'tiktok:1', product: 'Other product', runId: 'older-run', mode: 'draft', final: 'x.mp4' }, stateRoot);
        await markRecreated({ videoId: 'tiktok:2', product: 'Fizz', runId: ctx.runId, mode: 'draft', final: 'x.mp4' }, stateRoot);
        const { selected } = await rankStage(ctx, { stateRoot });
        expect(selected.map((s) => s.video.id)).toEqual(['tiktok:1', 'tiktok:2']);
    });

    it('selects nothing when no new video clears the outlier floor', async () => {
        const { ctx, stateRoot } = await setup({ minOutlier: 10 }); // #2 is ~5.6x the median, #1 (~45x) is already done
        await markRecreated({ videoId: 'tiktok:1', product: 'Fizz', runId: 'older-run', mode: 'draft', final: 'x.mp4' }, stateRoot);
        const { selected } = await rankStage(ctx, { stateRoot });
        expect(selected).toEqual([]);
    });
});
