import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

import type { RenderMode } from '../config.js';
import { mapLimit } from '../lib/concurrency.js';
import { hasHiggsfieldKey } from '../lib/env.js';
import { assertFfmpeg } from '../lib/ffmpeg.js';
import { downloadFile } from '../lib/http.js';
import type { StoredShotList } from '../recreate/schema.js';
import { renderMockCard } from '../render/cards.js';
import { HiggsfieldClient } from '../render/higgsfield.js';
import { buildPresenterImageRequest, buildShotRequest, type ShotRefs, type ShotRequest } from '../render/models.js';
import { stillToClip, stitch, type StitchClip } from '../render/stitch.js';
import { addCost, readCosts, readJson, readJsonIfExists, type RunContext, safeId, sumCosts, writeJson } from '../run.js';
import { markRecreated } from '../state.js';
import type { RankedVideo } from '../types.js';

const SOURCE_MEDIA_HOSTS = /(tiktokcdn|tiktokv|byteoversea|muscdn|cdninstagram|fbcdn|instagram\.com|tiktok\.com|api\.apify\.com)/i;

/**
 * Recreation rule enforcement: only the user's own product images and our generated presenter may be
 * sent to Higgsfield as references. Anything from the source videos (downloads, extracted frames,
 * creator CDN URLs) is rejected, so creator faces/footage can never become a character reference.
 */
export function assertAllowedReference(ref: string, runDir: string): void {
    if (/^https?:\/\//i.test(ref)) {
        if (SOURCE_MEDIA_HOSTS.test(new URL(ref).host)) throw new Error(`Refusing to use source-platform media as a reference: ${new URL(ref).host}`);
        return;
    }
    const rel = relative(resolve(runDir, '..'), resolve(ref));
    if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error(`Refusing to use a pipeline artifact as a reference (runs/ may contain source frames): ${ref}`);
}

function frameSize(mode: RenderMode, finalResolution: string): { width: number; height: number } {
    return mode === 'final' && finalResolution === '1080p' ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

const hashBody = (r: ShotRequest) => createHash('sha256').update(JSON.stringify({ p: r.modelPath, b: r.body })).digest('hex').slice(0, 16);

interface ShotOutcome {
    index: number;
    status: 'mock' | 'completed' | 'cached' | 'skipped-budget' | 'failed';
    clip: string;
    requestId?: string;
    modelPath?: string;
    bodyHash?: string;
    usd?: number;
    /** Higgsfield output URL (kept so a failed download can be retried without paying again). */
    outputUrl?: string;
    error?: string;
}

export interface RenderManifest {
    videoId: string;
    mode: RenderMode;
    model: string;
    final: string;
    shots: ShotOutcome[];
    presenterImageUrl?: string | null;
    requests?: ShotRequest[];
    estimatedUsd?: number;
}

function estimateFromTable(ctx: RunContext, req: ShotRequest): number {
    const key = `${ctx.config.render.model}:${req.resolution}`;
    const perSecond = ctx.config.budget.usdPerSecond[key] ?? 0.2;
    return perSecond * req.generatedSeconds;
}

async function placeholderClip(dir: string, index: number, total: number, seconds: number, label: string, detail: string, size: { width: number; height: number }) {
    const png = join(dir, `placeholder-${String(index).padStart(2, '0')}.png`);
    const mp4 = join(dir, `placeholder-${String(index).padStart(2, '0')}.mp4`);
    await renderMockCard(png, { index, total, beat: label, framing: '', camera: '', prompt: detail, line: '', seconds, model: 'n/a' }, size);
    await stillToClip(png, mp4, seconds);
    return mp4;
}

/** Stage 6: render each shot (mock / Higgsfield draft / Higgsfield final), stitch, burn in text. */
export async function renderStage(ctx: RunContext, opts: { only?: string; stateRoot?: string } = {}): Promise<RenderManifest[]> {
    await assertFfmpeg();
    const mode = ctx.config.render.mode;
    if (mode !== 'mock' && !hasHiggsfieldKey()) {
        throw new Error(`render.mode=${mode} needs HF_API_KEY in .env.local. Use --mode mock until the key exists.`);
    }
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const manifests: RenderManifest[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const manifest = await renderOne(ctx, ranked, mode);
        manifests.push(manifest);
        // Mock renders cost nothing and prove nothing, so only real renders count as "recreated".
        if (mode !== 'mock' && manifest.shots.some((s) => s.status === 'completed' || s.status === 'cached')) {
            await markRecreated({ videoId: ranked.video.id, product: ctx.config.product.name, runId: ctx.runId, mode, final: manifest.final }, opts.stateRoot);
        }
    }
    return manifests;
}

async function renderOne(ctx: RunContext, ranked: RankedVideo, mode: RenderMode): Promise<RenderManifest> {
    const rel = `videos/${safeId(ranked.video.id)}`;
    const vdir = join(ctx.dir, rel);
    const outDir = join(vdir, 'render', mode);
    const shotsDir = join(outDir, 'shots');
    await mkdir(shotsDir, { recursive: true });
    const { shotList } = await readJson<StoredShotList>(ctx, `${rel}/shotlist.json`);
    const r = ctx.config.render;
    const size = frameSize(mode, r.finalResolution);
    const total = shotList.shots.length;
    const previous = await readJsonIfExists<RenderManifest>(ctx, `${rel}/render/${mode}/manifest.json`);

    let outcomes: ShotOutcome[];
    let presenterImageUrl: string | null = null;
    let requests: ShotRequest[] | undefined;
    let estimatedUsd: number | undefined;

    if (mode === 'mock') {
        // Dry run: build the exact Higgsfield requests a draft render would send, price them, and render placeholder cards.
        const refs: ShotRefs = { presenterImageUrl: r.presenterReference ? '<generated-presenter-image>' : null, productImageUrls: ctx.config.product.images.map((p) => (/^https?:/.test(p) ? p : `<upload:${p}>`)) };
        requests = shotList.shots.map((s) => buildShotRequest(s, shotList, refs, ctx.config, 'draft'));
        estimatedUsd = Number(requests.reduce((t, q) => t + estimateFromTable(ctx, q), 0).toFixed(2));
        outcomes = [];
        for (const [i, shot] of shotList.shots.entries()) {
            const png = join(shotsDir, `shot-${String(i + 1).padStart(2, '0')}.png`);
            const mp4 = png.replace(/\.png$/, '.mp4');
            const req = requests[i] as ShotRequest;
            await renderMockCard(
                png,
                { index: i + 1, total, beat: shot.beat, framing: shot.framing, camera: shot.camera, prompt: shot.visualPrompt, line: shot.voiceoverLine, seconds: shot.durationSeconds, model: req.modelPath },
                size,
            );
            await stillToClip(png, mp4, shot.durationSeconds);
            outcomes.push({ index: i + 1, status: 'mock', clip: mp4, modelPath: req.modelPath });
        }
        ctx.log.info(`Mock render for ${ranked.video.id}: ${total} shots; a draft render would cost about $${estimatedUsd}`);
    } else {
        const client = new HiggsfieldClient();
        const budget = ctx.config.budget;
        const isVideo = (c: { item: string }) => c.item.includes(ranked.video.id);
        let reserved = 0;
        const canSpend = async (usd: number) => {
            const costs = await readCosts(ctx);
            const run = sumCosts(costs, (c) => c.service === 'higgsfield') + reserved;
            const vid = sumCosts(costs, (c) => c.service === 'higgsfield' && isVideo(c)) + reserved;
            return run + usd <= budget.maxUsdPerRun && vid + usd <= budget.maxUsdPerVideo;
        };

        // Product references: user-supplied images only (URLs as-is, local files uploaded). Uploads are cached per
        // run by content hash: a fresh upload URL changes every request body and would defeat the clip cache.
        const productImageUrls: string[] = [];
        const uploads = (await readJsonIfExists<Record<string, string>>(ctx, 'render/uploads.json')) ?? {};
        for (const img of ctx.config.product.images) {
            assertAllowedReference(img, ctx.dir);
            if (/^https?:\/\//i.test(img)) {
                productImageUrls.push(img);
                continue;
            }
            const key = createHash('sha256').update(await readFile(img)).digest('hex');
            uploads[key] ??= await client.uploadFile(img);
            productImageUrls.push(uploads[key]);
        }
        await writeJson(ctx, 'render/uploads.json', uploads);

        // Presenter still: generated once per video, cached so draft and final use the same AI character.
        if (r.presenterReference && shotList.shots.some((s) => s.usesPresenter)) {
            const cached = await readJsonIfExists<{ url: string }>(ctx, `${rel}/render/presenter.json`);
            if (cached?.url) presenterImageUrl = cached.url;
            else if (await canSpend(budget.usdPerImage)) {
                try {
                    const req = buildPresenterImageRequest(shotList, ctx.config);
                    const handle = await client.submit(req.modelPath, req.body);
                    const res = await client.wait(handle, { pollMs: r.pollIntervalMs, timeoutMs: r.timeoutMs });
                    presenterImageUrl = res.status === 'completed' ? (res.images?.[0]?.url ?? null) : null;
                    if (presenterImageUrl) {
                        await addCost(ctx, { service: 'higgsfield', item: `presenter image ${ranked.video.id}`, usd: budget.usdPerImage, estimated: true });
                        await writeJson(ctx, `${rel}/render/presenter.json`, { url: presenterImageUrl, requestId: handle.request_id, prompt: req.body.prompt });
                        await downloadFile(presenterImageUrl, join(vdir, 'render', 'presenter.png')).catch(() => {});
                    } else ctx.log.warn(`Presenter image ${res.status}; shots will use text-only prompts`);
                } catch (error) {
                    ctx.log.warn('Presenter image failed; continuing with text-only presenter prompts', { error: String(error) });
                }
            }
        }
        const refs: ShotRefs = { presenterImageUrl, productImageUrls };

        outcomes = await mapLimit(shotList.shots, r.concurrency, async (shot, i): Promise<ShotOutcome> => {
            const index = i + 1;
            const clip = join(shotsDir, `shot-${String(index).padStart(2, '0')}.mp4`);
            const req = buildShotRequest(shot, shotList, refs, ctx.config, mode);
            const bodyHash = hashBody(req);
            const prev = previous?.shots.find((s) => s.index === index);
            if (prev && prev.bodyHash === bodyHash && (prev.status === 'completed' || prev.status === 'cached') && existsSync(clip)) {
                ctx.log.info(`Shot ${index}: reusing existing clip (same request)`);
                return { ...prev, status: 'cached' };
            }
            if (prev && prev.bodyHash === bodyHash && prev.outputUrl && !existsSync(clip)) {
                try {
                    await downloadFile(prev.outputUrl, clip);
                    ctx.log.info(`Shot ${index}: downloaded the already-paid output from the previous attempt`);
                    return { ...prev, status: 'cached', clip, error: undefined };
                } catch {
                    ctx.log.warn(`Shot ${index}: previous output URL expired; generating again`);
                }
            }
            const usd = (await client.estimate(req.modelPath, req.body))?.usd ?? estimateFromTable(ctx, req);
            if (!(await canSpend(usd))) {
                ctx.log.warn(`Shot ${index}: skipped, would exceed budget ($${usd.toFixed(2)})`);
                return { index, status: 'skipped-budget', clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'SKIPPED: budget cap', shot.visualPrompt, size), modelPath: req.modelPath, usd };
            }
            reserved += usd;
            try {
                const handle = await client.submit(req.modelPath, req.body, `${ctx.runId}-${safeId(ranked.video.id)}-${mode}-${index}-${bodyHash}`);
                ctx.log.info(`Shot ${index}/${total}: submitted ${req.modelPath}`, { requestId: handle.request_id, usd: Number(usd.toFixed(3)) });
                const res = await client.wait(handle, { pollMs: r.pollIntervalMs, timeoutMs: r.timeoutMs, onStatus: (s) => ctx.log.info(`Shot ${index}: ${s}`) });
                if (res.status !== 'completed' || !res.video?.url) {
                    // failed / nsfw / canceled are not charged by Higgsfield.
                    return { index, status: 'failed', error: `${res.status}${res.error ? `: ${res.error}` : ''}`, requestId: handle.request_id, modelPath: req.modelPath, bodyHash, clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, `FAILED: ${res.status}`, shot.visualPrompt, size) };
                }
                // Charged once completed, so book the cost before downloading (outputs stay available for at least 7 days).
                await addCost(ctx, { service: 'higgsfield', item: `${mode} shot ${index} ${ranked.video.id} ${req.modelPath}`, usd, estimated: true });
                try {
                    await downloadFile(res.video.url, clip);
                } catch (error) {
                    const placeholder = await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'DOWNLOAD FAILED', 'Re-run render to retry the download (no new charge).', size);
                    return { index, status: 'failed', error: String(error), clip: placeholder, outputUrl: res.video.url, requestId: handle.request_id, modelPath: req.modelPath, bodyHash, usd };
                }
                return { index, status: 'completed', clip, outputUrl: res.video.url, requestId: handle.request_id, modelPath: req.modelPath, bodyHash, usd };
            } catch (error) {
                ctx.log.error(`Shot ${index} failed`, { error: String(error) });
                return { index, status: 'failed', error: String(error), modelPath: req.modelPath, bodyHash, clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'FAILED', String(error), size) };
            } finally {
                reserved -= usd;
            }
        });
    }

    const clips: StitchClip[] = shotList.shots.map((s, i) => ({ path: (outcomes[i] as ShotOutcome).clip, seconds: s.durationSeconds, onScreenText: s.onScreenText }));
    const finalPath = join(outDir, 'final.mp4');
    await stitch(clips, finalPath, { ...size, textStyle: shotList.textStyle, burnText: r.burnText, workDir: outDir });
    await copyFile(finalPath, join(vdir, 'final.mp4'));
    const manifest: RenderManifest = { videoId: ranked.video.id, mode, model: r.model, final: join(vdir, 'final.mp4'), shots: outcomes, presenterImageUrl, requests, estimatedUsd };
    await writeJson(ctx, `${rel}/render/${mode}/manifest.json`, manifest);
    const failed = outcomes.filter((o) => o.status === 'failed' || o.status === 'skipped-budget').length;
    ctx.log.info(`Rendered ${ranked.video.id} (${mode}) -> ${relative(process.cwd(), join(vdir, 'final.mp4'))}${failed ? ` with ${failed} placeholder shot(s)` : ''}`);
    return manifest;
}
