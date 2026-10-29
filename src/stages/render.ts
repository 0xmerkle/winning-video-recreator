import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

import type { RenderMode } from '../config.js';
import { mapLimit } from '../lib/concurrency.js';
import { hasHiggsfieldKey, hasSecret } from '../lib/env.js';
import { assertFfmpeg, ffmpeg } from '../lib/ffmpeg.js';
import { downloadFile } from '../lib/http.js';
import type { PlannedShot, ShotList, StoredShotList } from '../recreate/schema.js';
import { renderMockCard } from '../render/cards.js';
import { createRenderClient, type GenerateOptions, type RenderClient } from '../render/client.js';
import { buildKeyframePrompt, buildShotRequest, castImagePrompt, imageModelFor, presenterImagePrompt, setPlatePrompt, type ShotRefs, type ShotRequest } from '../render/models.js';
import { stillToClip, stitch, type StitchClip } from '../render/stitch.js';
import { buildOpeningFramePrompt, buildTakeRequest, planTake, type TakePlan } from '../render/take.js';
import { addCost, readCosts, readJson, readJsonIfExists, type RunContext, safeId, sumCosts, writeJson } from '../run.js';
import { markRecreated } from '../state.js';
import type { RankedVideo } from '../types.js';

const SOURCE_MEDIA_HOSTS = /(tiktokcdn|tiktokv|byteoversea|muscdn|cdninstagram|fbcdn|instagram\.com|tiktok\.com|api\.apify\.com)/i;

/**
 * Recreation rule enforcement: only the user's own product images and our generated cast stills may be
 * sent to the video provider as references. Anything from the source videos (downloads, extracted frames,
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

function frameSize(resolution: string): { width: number; height: number } {
    return resolution === '1080p' ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

/** Each model/resolution renders into its own folder, so switching models keeps the other version. */
const renderDirName = (mode: RenderMode, r: { model: string; resolution: string; strategy: string }) =>
    mode === 'mock' ? 'mock' : `${r.model}-${r.resolution}${r.strategy === 'shots' ? '-shots' : ''}`;

/** Storyboard runs on Sume only (it needs image editing and image-to-video in one place) and needs a cast. */
const usesStoryboard = (r: { storyboard: boolean; provider: string; strategy: string }, list: { cast?: unknown[]; shots: { firstFrame?: string }[] }) =>
    r.strategy === 'shots' && r.storyboard && r.provider === 'sume' && Boolean(list.cast?.length) && list.shots.some((s) => Boolean(s.firstFrame));

const hashBody = (r: ShotRequest) => createHash('sha256').update(JSON.stringify({ p: r.modelPath, b: r.body })).digest('hex').slice(0, 16);

interface ShotOutcome {
    index: number;
    status: 'mock' | 'completed' | 'cached' | 'skipped-budget' | 'failed';
    clip: string;
    requestId?: string;
    modelPath?: string;
    bodyHash?: string;
    usd?: number;
    /** Provider output URL (kept so a failed download can be retried without paying again). */
    outputUrl?: string;
    error?: string;
}

export interface RenderManifest {
    videoId: string;
    mode: RenderMode;
    provider?: string;
    resolution?: string;
    strategy?: string;
    storyboard?: boolean;
    model: string;
    final: string;
    shots: ShotOutcome[];
    presenterImageUrl?: string | null;
    castImageUrls?: Record<string, string>;
    keyframeUrls?: Record<number, string>;
    requests?: ShotRequest[];
    estimatedUsd?: number;
}

/** Services whose spend counts against budget.maxUsdPerRun / maxUsdPerVideo. */
const RENDER_SERVICES = new Set(['higgsfield', 'sume']);

function estimateFromTable(ctx: RunContext, req: ShotRequest): number {
    const { provider, model } = ctx.config.render;
    const table = ctx.config.budget.usdPerSecond;
    // Unknown model/resolution: assume an expensive rate so the budget check errs on the safe side.
    const perSecond = table[`${provider}:${model}:${req.resolution}`] ?? table[`${model}:${req.resolution}`] ?? 0.6;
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
    const provider = ctx.config.render.provider;
    if (mode !== 'mock' && provider === 'higgsfield' && !hasHiggsfieldKey()) {
        throw new Error(`render.mode=${mode} on Higgsfield needs HF_API_KEY in .env.local. Use --mode mock until the key exists.`);
    }
    if (mode !== 'mock' && provider === 'sume' && !hasSecret('SUME_API_KEY')) {
        throw new Error(`render.mode=${mode} on Sume needs SUME_API_KEY in .env.local. Use --mode mock until the key exists.`);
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
    const r = ctx.config.render;
    const dirName = renderDirName(mode, r);
    const outDir = join(vdir, 'render', dirName);
    const shotsDir = join(outDir, 'shots');
    await mkdir(shotsDir, { recursive: true });
    const { shotList } = await readJson<StoredShotList>(ctx, `${rel}/shotlist.json`);
    const size = frameSize(r.resolution);
    const total = shotList.shots.length;
    const previous = await readJsonIfExists<RenderManifest>(ctx, `${rel}/render/${dirName}/manifest.json`);
    const storyboard = usesStoryboard(r, shotList);
    // Single take: the whole video in as few generations as the model allows (Sume only).
    const single = r.strategy === 'single' && r.provider === 'sume';
    const plan = single ? planTake(shotList, r.model) : null;

    let outcomes: ShotOutcome[];
    let presenterImageUrl: string | null = null;
    let castImageUrls: Record<string, string> | undefined;
    let keyframeUrls: Record<number, string> | undefined;
    let requests: ShotRequest[] | undefined;
    let estimatedUsd: number | undefined;

    if (mode === 'mock') {
        // Dry run: build the exact requests a live render would send, price them, and render placeholder cards.
        const castImageUrls = Object.fromEntries((shotList.cast ?? []).map((c) => [c.name, `<cast-still:${c.name}>`]));
        const refs: ShotRefs = {
            presenterImageUrl: r.presenterReference ? '<generated-presenter-image>' : null,
            castImageUrls: r.presenterReference ? castImageUrls : {},
            productImageUrls: ctx.config.product.images.map((p) => (/^https?:/.test(p) ? p : `<upload:${p}>`)),
            keyframeUrls: storyboard ? Object.fromEntries(shotList.shots.map((s) => [s.index, `<keyframe:${s.index}>`])) : undefined,
            endKeyframeUrls: storyboard ? Object.fromEntries(shotList.shots.filter((s) => s.lastFrame?.trim()).map((s) => [s.index, `<end-keyframe:${s.index}>`])) : undefined,
        };
        requests = plan
            ? plan.segments.map((seg, i) => buildTakeRequest(seg, shotList, ctx.config, { setUrl: '<set-still>', castImageUrls: refs.castImageUrls, productImageUrls: refs.productImageUrls, openingFrameUrl: r.storyboard ? '<opening-frame>' : null }, i > 0 ? `<last-frame-of-segment-${i}>` : null))
            : shotList.shots.map((s) => buildShotRequest(s, shotList, refs, ctx.config));
        // Stills: one per cast member in frame, plus the set, one keyframe per shot and an end keyframe per moving shot.
        const endFrames = shotList.shots.filter((s) => s.lastFrame?.trim()).length;
        const stills = Object.keys(refs.castImageUrls).length + (storyboard ? 1 + shotList.shots.length + endFrames : plan ? 1 + (r.storyboard ? 1 : 0) : 0);
        estimatedUsd = Number((requests.reduce((t, q) => t + estimateFromTable(ctx, q), 0) + stills * ctx.config.budget.usdPerImage).toFixed(2));
        if (storyboard) {
            const inputs = (s: PlannedShot) => keyframeInputs(s, shotList, true, ctx.config.product.images.length > 0);
            await writeJson(ctx, `${rel}/render/mock/keyframe-prompts.json`, shotList.shots.map((s) => ({
                index: s.index,
                prompt: buildKeyframePrompt(s, shotList, inputs(s)),
                ...(s.lastFrame?.trim() ? { endPrompt: buildKeyframePrompt(s, shotList, inputs(s), 'last') } : {}),
            })));
        }
        outcomes = [];
        if (plan) {
            for (const [i, seg] of plan.segments.entries()) {
                const png = join(shotsDir, `take-${String(i + 1).padStart(2, '0')}.png`);
                const mp4 = png.replace(/\.png$/, '.mp4');
                const req = requests[i] as ShotRequest;
                await renderMockCard(png, { index: i + 1, total: plan.segments.length, beat: `take ${i + 1}`, framing: `${seg.shots.length} shots`, camera: '', prompt: String(req.body.prompt), line: '', seconds: seg.duration, model: req.modelPath }, size);
                await stillToClip(png, mp4, seg.duration);
                outcomes.push({ index: i + 1, status: 'mock', clip: mp4, modelPath: req.modelPath });
            }
        }
        for (const [i, shot] of (plan ? [] : shotList.shots).entries()) {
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
        const how = plan ? `${plan.segments.length} take(s) of ${plan.segments.map((s) => `${s.duration}s`).join(' + ')}${plan.scale < 1 ? ` (tightened ${Math.round((1 - plan.scale) * 100)}%)` : ''}` : `${total} shots${storyboard ? ', storyboarded' : ''}`;
        ctx.log.info(`Mock render for ${ranked.video.id}: ${how}; a live ${r.model} ${r.resolution} render would cost about $${estimatedUsd}`);
    } else {
        const client = createRenderClient(ctx.config);
        const budget = ctx.config.budget;
        const isVideo = (c: { item: string }) => c.item.includes(ranked.video.id);
        let reserved = 0;
        const canSpend = async (usd: number) => {
            const costs = await readCosts(ctx);
            const run = sumCosts(costs, (c) => RENDER_SERVICES.has(c.service)) + reserved;
            const vid = sumCosts(costs, (c) => RENDER_SERVICES.has(c.service) && isVideo(c)) + reserved;
            return run + usd <= budget.maxUsdPerRun && vid + usd <= budget.maxUsdPerVideo;
        };
        const waitOpts = (label: string): GenerateOptions => ({ pollMs: r.pollIntervalMs, timeoutMs: r.timeoutMs, onStatus: (s) => ctx.log.info(`${label}: ${s}`) });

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

        // People references: one candid still per cast member (or one presenter still for older shot lists),
        // generated once per video and cached so every model and resolution keeps the same people.
        const stillUrls: Record<string, string> = {};
        if (r.presenterReference && shotList.cast?.length) {
            const cached = (await readJsonIfExists<Record<string, { url: string; key?: string }>>(ctx, `${rel}/render/cast.json`)) ?? {};
            for (const member of shotList.cast) {
                if (!shotList.shots.some((s) => s.inFrame?.includes(member.name))) continue;
                // Keyed by the prompt, so a corrected description (say, a missing "woman") makes a new photo.
                const prompt = castImagePrompt(member);
                const key = createHash('sha256').update(prompt).digest('hex').slice(0, 16);
                // Entries from before keys existed count as stale: their prompts lacked the woman/man tag.
                const hit = cached[member.name]?.key === key ? cached[member.name]?.url : undefined;
                const url = hit ?? (await generateStill(ctx, client, ranked, `cast ${member.name}`, prompt, canSpend, waitOpts(`Still ${member.name}`)));
                if (!url) continue;
                stillUrls[member.name] = url;
                if (!hit) {
                    cached[member.name] = { url, key };
                    await writeJson(ctx, `${rel}/render/cast.json`, cached);
                    await downloadFile(url, join(vdir, 'render', `cast-${safeId(member.name)}.png`)).catch(() => {});
                }
            }
        } else if (r.presenterReference && shotList.shots.some((s) => s.usesPresenter)) {
            const cached = await readJsonIfExists<{ url: string }>(ctx, `${rel}/render/presenter.json`);
            presenterImageUrl = cached?.url ?? (await generateStill(ctx, client, ranked, 'presenter', presenterImagePrompt(shotList), canSpend, waitOpts('Presenter still')));
            if (presenterImageUrl && !cached?.url) {
                await writeJson(ctx, `${rel}/render/presenter.json`, { url: presenterImageUrl, prompt: presenterImagePrompt(shotList) });
                await downloadFile(presenterImageUrl, join(vdir, 'render', 'presenter.png')).catch(() => {});
            }
        }
        const refs: ShotRefs = { presenterImageUrl, castImageUrls: (castImageUrls = stillUrls), productImageUrls };

        // The set still (an empty room) anchors the location for both the storyboard and single takes.
        // Cached per video by prompt, so switching models or strategies reuses it.
        const board = (await readJsonIfExists<{ set?: { url: string; key: string }; keyframes: Record<string, { url: string; key: string }> }>(ctx, `${rel}/render/storyboard.json`)) ?? { keyframes: {} };
        const save = () => writeJson(ctx, `${rel}/render/storyboard.json`, board);
        const keyOf = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
        if ((storyboard || single) && shotList.set) {
            const setPrompt = setPlatePrompt(shotList.set);
            if (board.set?.key !== keyOf(setPrompt)) {
                const url = await generateStill(ctx, client, ranked, 'set', setPrompt, canSpend, waitOpts('Set still'), { model: r.keyframeModel });
                board.set = url ? { url, key: keyOf(setPrompt) } : undefined;
                await save();
                if (url) await downloadFile(url, join(vdir, 'render', 'set.png')).catch(() => {});
            }
        }

        // Storyboard: one composed first frame per shot (set + people in frame + product), plus an end frame for
        // moving shots. Cached per video by prompt and inputs, so switching models animates the same frames.
        if (storyboard) {
            const frames = { first: {} as Record<number, string>, last: {} as Record<number, string> };
            // One job per frame: every shot's first frame, plus an end frame for shots whose camera moves elsewhere.
            const jobs = shotList.shots.flatMap((shot) => [
                { shot, which: 'first' as const },
                ...(shot.lastFrame?.trim() ? [{ shot, which: 'last' as const }] : []),
            ]);
            await mapLimit(jobs, r.concurrency, async ({ shot, which }) => {
                const inputs = keyframeInputs(shot, shotList, Boolean(board.set), productImageUrls.length > 0);
                const people = inputs.people.filter((n) => stillUrls[n]);
                const prompt = buildKeyframePrompt(shot, shotList, { ...inputs, people }, which);
                const imageUrls = [...(board.set ? [board.set.url] : []), ...people.map((n) => stillUrls[n] as string), ...(inputs.product ? [productImageUrls[0] as string] : [])];
                const key = keyOf(JSON.stringify({ prompt, imageUrls }));
                const slot = which === 'first' ? String(shot.index) : `${shot.index}-end`;
                const label = which === 'first' ? `keyframe ${shot.index}` : `end keyframe ${shot.index}`;
                const cached = board.keyframes[slot];
                const url = cached?.key === key ? cached.url : await generateStill(ctx, client, ranked, label, prompt, canSpend, waitOpts(label), { model: r.keyframeModel, imageUrls });
                if (!url) return;
                frames[which][shot.index] = url;
                if (cached?.key !== key) {
                    board.keyframes[slot] = { url, key };
                    const file = `shot-${String(shot.index).padStart(2, '0')}${which === 'last' ? '-end' : ''}.png`;
                    await downloadFile(url, join(vdir, 'render', 'keyframes', file)).catch(() => {});
                }
            });
            await save();
            keyframeUrls = frames.first;
            refs.keyframeUrls = frames.first;
            // An end frame only helps when the shot also has its first frame.
            refs.endKeyframeUrls = Object.fromEntries(Object.entries(frames.last).filter(([i]) => frames.first[Number(i)]));
            const missing = shotList.shots.filter((s) => !keyframeUrls?.[s.index]).map((s) => s.index);
            if (missing.length) ctx.log.warn(`No keyframe for shot(s) ${missing.join(', ')}; they use text plus references instead`);
        }

        if (plan) {
            // Opening frame: the first shot composed from the set, its people and the real product photo, so the
            // product is in the take from the first frame on. Cached with the storyboard.
            let openingFrameUrl: string | null = null;
            if (r.storyboard) {
                // Everyone who plays, not only the first shot's people: anyone missing from the opening frame gets
                // invented from text (Sume takes no references next to a start frame) and drifts from their photo.
                const firstPeople = [...new Set(shotList.shots.flatMap((s) => s.inFrame ?? []))].filter((n) => stillUrls[n]).slice(0, 4);
                const hasProduct = productImageUrls.length > 0 && shotList.shots.some((s) => s.usesProductImage);
                const prompt = buildOpeningFramePrompt(shotList, firstPeople, Boolean(board.set), hasProduct);
                const imageUrls = [...(board.set ? [board.set.url] : []), ...firstPeople.map((n) => stillUrls[n] as string), ...(hasProduct ? [productImageUrls[0] as string] : [])];
                const key = keyOf(JSON.stringify({ prompt, imageUrls }));
                const cached = board.keyframes.opening;
                openingFrameUrl = cached?.key === key ? cached.url : await generateStill(ctx, client, ranked, 'opening frame', prompt, canSpend, waitOpts('Opening frame'), { model: r.keyframeModel, imageUrls });
                if (openingFrameUrl && cached?.key !== key) {
                    board.keyframes.opening = { url: openingFrameUrl, key };
                    await save();
                    await downloadFile(openingFrameUrl, join(vdir, 'render', 'opening-frame.png')).catch(() => {});
                }
            }
            keyframeUrls = openingFrameUrl ? { 0: openingFrameUrl } : undefined;
            outcomes = await renderTakes(ctx, client, ranked, plan, shotList, {
                openingFrameUrl,
                setUrl: board.set?.url ?? null,
                castImageUrls: stillUrls,
                productImageUrls,
                shotsDir,
                previous,
                canSpend,
                waitOpts,
                size,
                uploads,
                idemPrefix: `${ctx.runId}-${safeId(ranked.video.id)}-${dirName}`,
            });
            await writeJson(ctx, 'render/uploads.json', uploads);
        } else outcomes = await mapLimit(shotList.shots, r.concurrency, async (shot, i): Promise<ShotOutcome> => {
            const index = i + 1;
            const clip = join(shotsDir, `shot-${String(index).padStart(2, '0')}.mp4`);
            const req = buildShotRequest(shot, shotList, refs, ctx.config);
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
            const usd = (await client.estimateUsd(req)) ?? estimateFromTable(ctx, req);
            if (!(await canSpend(usd))) {
                ctx.log.warn(`Shot ${index}: skipped, would exceed budget ($${usd.toFixed(2)})`);
                return { index, status: 'skipped-budget', clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'SKIPPED: budget cap', shot.visualPrompt, size), modelPath: req.modelPath, usd };
            }
            reserved += usd;
            try {
                const res = await client.generateVideo(req, `${ctx.runId}-${safeId(ranked.video.id)}-${mode}-${index}-${bodyHash}`, {
                    ...waitOpts(`Shot ${index}`),
                    onSubmitted: (id) => ctx.log.info(`Shot ${index}/${total}: submitted ${req.modelPath}`, { requestId: id, usd: Number(usd.toFixed(3)) }),
                });
                if (res.status !== 'completed' || !res.url) {
                    // Failed, moderated and canceled jobs are refunded by both providers. A Sume "timeout" is still
                    // running (and billed); its job id is in the manifest to check later instead of resubmitting.
                    return { index, status: 'failed', error: `${res.status}${res.error ? `: ${res.error}` : ''}`, requestId: res.requestId, modelPath: req.modelPath, bodyHash, clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, `FAILED: ${res.status}`, shot.visualPrompt, size) };
                }
                // Charged once completed, so book the cost before downloading.
                await addCost(ctx, { service: client.provider, item: `${mode} shot ${index} ${ranked.video.id} ${req.modelPath}`, usd, estimated: true });
                try {
                    await downloadFile(res.url, clip);
                } catch (error) {
                    const placeholder = await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'DOWNLOAD FAILED', 'Re-run render to retry the download (no new charge).', size);
                    return { index, status: 'failed', error: String(error), clip: placeholder, outputUrl: res.url, requestId: res.requestId, modelPath: req.modelPath, bodyHash, usd };
                }
                return { index, status: 'completed', clip, outputUrl: res.url, requestId: res.requestId, modelPath: req.modelPath, bodyHash, usd };
            } catch (error) {
                ctx.log.error(`Shot ${index} failed`, { error: String(error) });
                return { index, status: 'failed', error: String(error), modelPath: req.modelPath, bodyHash, clip: await placeholderClip(shotsDir, index, total, shot.durationSeconds, 'FAILED', String(error), size) };
            } finally {
                reserved -= usd;
            }
        });
    }

    const clips: StitchClip[] = plan
        ? plan.segments.map((seg, i) => ({ path: (outcomes[i] as ShotOutcome).clip, seconds: seg.duration, onScreenText: '' }))
        : shotList.shots.map((s, i) => ({ path: (outcomes[i] as ShotOutcome).clip, seconds: s.durationSeconds, onScreenText: s.onScreenText }));
    const finalPath = join(outDir, 'final.mp4');
    const textTimeline = plan?.timeline.map((w) => ({ text: w.shot.onScreenText, start: w.start, end: w.end }));
    await stitch(clips, finalPath, { ...size, textStyle: shotList.textStyle, burnText: r.burnText, workDir: outDir, textTimeline });
    await copyFile(finalPath, join(vdir, 'final.mp4'));
    const manifest: RenderManifest = {
        videoId: ranked.video.id, mode, provider: r.provider, model: r.model, resolution: r.resolution, strategy: plan ? 'single' : 'shots', storyboard, final: join(vdir, 'final.mp4'),
        shots: outcomes, presenterImageUrl, castImageUrls, keyframeUrls, requests, estimatedUsd,
    };
    await writeJson(ctx, `${rel}/render/${dirName}/manifest.json`, manifest);
    const failed = outcomes.filter((o) => o.status === 'failed' || o.status === 'skipped-budget').length;
    ctx.log.info(`Rendered ${ranked.video.id} (${dirName}) -> ${relative(process.cwd(), join(vdir, 'final.mp4'))}${failed ? ` with ${failed} placeholder shot(s)` : ''}`);
    return manifest;
}

/** Generates one reference still within budget. Returns its URL, or null (shots then fall back to text-only people). */
async function generateStill(
    ctx: RunContext,
    client: RenderClient,
    ranked: RankedVideo,
    label: string,
    prompt: string,
    canSpend: (usd: number) => Promise<boolean>,
    opts: GenerateOptions,
    image: { model?: string; imageUrls?: string[] } = {},
): Promise<string | null> {
    const usd = ctx.config.budget.usdPerImage;
    if (!(await canSpend(usd))) {
        ctx.log.warn(`Skipped the ${label} still: would exceed budget`);
        return null;
    }
    const model = image.model ?? imageModelFor(ctx.config);
    try {
        const idem = `${ctx.runId}-${safeId(ranked.video.id)}-still-${safeId(label)}-${createHash('sha256').update(JSON.stringify([model, prompt, image.imageUrls ?? []])).digest('hex').slice(0, 12)}`;
        const res = await client.generateImage(model, prompt, idem, opts, image.imageUrls);
        if (res.status !== 'completed' || !res.url) {
            ctx.log.warn(`The ${label} still ${res.status}; shots will describe this person in text only`, { error: res.error });
            return null;
        }
        await addCost(ctx, { service: client.provider, item: `${label} still ${ranked.video.id} ${model}`, usd, estimated: true });
        return res.url;
    } catch (error) {
        ctx.log.warn(`The ${label} still failed; shots will describe this person in text only`, { error: String(error) });
        return null;
    }
}

/** Which input photos a shot's keyframe is composed from: the set still, the people in frame, the product. */
function keyframeInputs(shot: PlannedShot, list: ShotList, hasSet: boolean, hasProduct: boolean): { set: boolean; people: string[]; product: boolean } {
    const known = new Set((list.cast ?? []).map((c) => c.name));
    return { set: hasSet, people: (shot.inFrame ?? []).filter((n) => known.has(n)).slice(0, 3), product: hasProduct && shot.usesProductImage };
}

/**
 * Renders a single-take plan: segments in order, each later one starting from the previous segment's last frame
 * so the seam continues the same moment. Paid clips are reused when a segment's request is unchanged.
 */
async function renderTakes(
    ctx: RunContext,
    client: RenderClient,
    ranked: RankedVideo,
    plan: TakePlan,
    shotList: ShotList,
    o: {
        openingFrameUrl: string | null;
        setUrl: string | null;
        castImageUrls: Record<string, string>;
        productImageUrls: string[];
        shotsDir: string;
        previous: RenderManifest | null;
        canSpend: (usd: number) => Promise<boolean>;
        waitOpts: (label: string) => GenerateOptions;
        size: { width: number; height: number };
        uploads: Record<string, string>;
        idemPrefix: string;
    },
): Promise<ShotOutcome[]> {
    const outcomes: ShotOutcome[] = [];
    let startFrame: string | null = null;
    for (const [i, seg] of plan.segments.entries()) {
        const index = i + 1;
        const clip = join(o.shotsDir, `take-${String(index).padStart(2, '0')}.mp4`);
        const req = buildTakeRequest(seg, shotList, ctx.config, { setUrl: o.setUrl, castImageUrls: o.castImageUrls, productImageUrls: o.productImageUrls, openingFrameUrl: o.openingFrameUrl }, startFrame);
        const bodyHash = hashBody(req);
        const prev = o.previous?.shots.find((s) => s.index === index);
        let outcome: ShotOutcome;
        if (prev && prev.bodyHash === bodyHash && (prev.status === 'completed' || prev.status === 'cached') && existsSync(clip)) {
            ctx.log.info(`Take ${index}: reusing existing clip (same request)`);
            outcome = { ...prev, status: 'cached', clip };
        } else {
            const usd = estimateFromTable(ctx, req);
            if (!(await o.canSpend(usd))) {
                ctx.log.warn(`Take ${index}: skipped, would exceed budget ($${usd.toFixed(2)})`);
                outcome = { index, status: 'skipped-budget', clip: await placeholderClip(o.shotsDir, index, plan.segments.length, seg.duration, 'SKIPPED: budget cap', 'single take', o.size), modelPath: req.modelPath, usd };
            } else {
                try {
                    const res = await client.generateVideo(req, `${o.idemPrefix}-take-${index}-${bodyHash}`, {
                        ...o.waitOpts(`Take ${index}`),
                        onSubmitted: (id) => ctx.log.info(`Take ${index}/${plan.segments.length} (${seg.duration}s, ${seg.shots.length} shots): submitted ${req.modelPath}`, { requestId: id, usd: Number(usd.toFixed(3)) }),
                    });
                    if (res.status !== 'completed' || !res.url) {
                        outcome = { index, status: 'failed', error: `${res.status}${res.error ? `: ${res.error}` : ''}`, requestId: res.requestId, modelPath: req.modelPath, bodyHash, clip: await placeholderClip(o.shotsDir, index, plan.segments.length, seg.duration, `FAILED: ${res.status}`, 'single take', o.size) };
                    } else {
                        await addCost(ctx, { service: client.provider, item: `take ${index} ${ranked.video.id} ${req.modelPath}`, usd, estimated: true });
                        await downloadFile(res.url, clip);
                        outcome = { index, status: 'completed', clip, outputUrl: res.url, requestId: res.requestId, modelPath: req.modelPath, bodyHash, usd };
                    }
                } catch (error) {
                    ctx.log.error(`Take ${index} failed`, { error: String(error) });
                    outcome = { index, status: 'failed', error: String(error), modelPath: req.modelPath, bodyHash, clip: await placeholderClip(o.shotsDir, index, plan.segments.length, seg.duration, 'FAILED', String(error), o.size) };
                }
            }
        }
        outcomes.push(outcome);
        // The next segment starts from this one's last frame (uploaded once per frame, cached by content).
        if (index < plan.segments.length && (outcome.status === 'completed' || outcome.status === 'cached')) {
            const frame = join(o.shotsDir, `take-${String(index).padStart(2, '0')}-last.png`);
            await ffmpeg(['-y', '-sseof', '-0.1', '-i', clip, '-frames:v', '1', '-update', '1', frame]);
            const key = createHash('sha256').update(await readFile(frame)).digest('hex');
            o.uploads[key] ??= await client.uploadFile(frame);
            startFrame = o.uploads[key];
        } else startFrame = null;
    }
    return outcomes;
}
