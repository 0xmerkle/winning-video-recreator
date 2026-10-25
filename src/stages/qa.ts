/**
 * QA stage: verify a rendered video before anyone sees it. Deterministic ffmpeg checks plus a Claude vision
 * review, graded per criterion (.claude/skills/verify-tenk-video/criteria/). Writes evidence that survives
 * cleanup to videos/<id>/qa/<label>/: qa.json, qa.md, frames/ and one contact sheet per shot.
 * Outcome: pass (no fails), fail (any fail; lists the shots to regenerate), or blocked (couldn't check).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { StoredBreakdown } from '../analyzers/schema.js';
import { hasSecret } from '../lib/env.js';
import { probe } from '../lib/ffmpeg.js';
import { type CheckResult, runDeterministicChecks, type Verdict } from '../qa/checks.js';
import { contactSheet, type VisionReview, visionReview } from '../qa/vision.js';
import type { StoredShotList } from '../recreate/schema.js';
import { usableRecordings } from '../render/screens.js';
import { readJson, type RunContext, safeId, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';
import type { RenderManifest } from './render.js';

export type QaOutcome = 'pass' | 'fail' | 'blocked';

export interface QaReport {
    videoId: string;
    label: string;
    video: string;
    outcome: QaOutcome;
    checks: CheckResult[];
    regenerate: { shot: number; reasons: string[]; fixHint: string }[];
    summary: string;
    model: string | null;
    createdAt: string;
}

export interface QaOptions {
    only?: string;
    mode?: 'mock' | 'draft' | 'final';
    /** Check this file instead of the render's own final.mp4 (overlay and trim checks are skipped). */
    videoPath?: string;
    /** Grade against this shot list instead of videos/<id>/shotlist.json. */
    shotlistPath?: string;
    label?: string;
    vision?: boolean;
}

/** Turns the vision review into per-criterion results (aggregating per-shot verdicts). */
export function visionResults(review: VisionReview, isApp: boolean): CheckResult[] {
    const worst = (vs: Verdict[]): Verdict => (vs.includes('fail') ? 'fail' : vs.includes('warn') ? 'warn' : 'pass');
    const per = (key: 'followsPlan' | 'moodMatches' | 'textPlacement') => review.shots.filter((s) => s[key] !== 'pass');
    const out: CheckResult[] = [
        { id: 'format-match', criterion: 'format', verdict: review.formatMatch.verdict, detail: review.formatMatch.evidence },
        isApp
            ? { id: 'app-shown', criterion: 'app', verdict: review.appShown.verdict, detail: review.appShown.evidence }
            : { id: 'app-shown', criterion: 'app', verdict: 'skip', detail: 'not an app product' },
        { id: 'presenter-consistency', criterion: 'presenter', verdict: review.presenterConsistency.verdict, detail: review.presenterConsistency.evidence },
    ];
    for (const [id, key, criterion] of [['plan-fidelity', 'followsPlan', 'plan'], ['mood', 'moodMatches', 'plan'], ['text-over-face', 'textPlacement', 'text']] as const) {
        const off = per(key);
        out.push({
            id, criterion,
            verdict: worst(review.shots.map((s) => s[key])),
            detail: off.length ? off.map((s) => `shot ${s.index} (${s[key]}): ${s.evidence}`).join(' | ') : 'every shot passes',
            shots: off.map((s) => s.index),
        });
    }
    const art = review.shots.filter((s) => s.artifacts.length && s.artifactSeverity !== 'none');
    out.push({
        id: 'ai-artifacts', criterion: 'artifacts',
        verdict: art.some((s) => s.artifactSeverity === 'serious') ? 'fail' : art.length ? 'warn' : 'pass',
        detail: art.length ? art.map((s) => `shot ${s.index} (${s.artifactSeverity}): ${s.artifacts.join(', ')}`).join(' | ') : 'none seen',
        shots: art.map((s) => s.index),
    });
    return out;
}

export function decide(checks: CheckResult[], review: VisionReview | null): { outcome: QaOutcome; regenerate: QaReport['regenerate'] } {
    const regen = new Map<number, { reasons: string[]; fixHint: string }>();
    const add = (shot: number, reason: string, hint = '') => {
        const r = regen.get(shot) ?? { reasons: [], fixHint: '' };
        if (!r.reasons.includes(reason)) r.reasons.push(reason);
        if (hint && !r.fixHint) r.fixHint = hint;
        regen.set(shot, r);
    };
    for (const c of checks) if (c.verdict === 'fail') for (const s of c.shots ?? []) add(s, c.id);
    for (const s of review?.shots ?? []) if (s.regenerate) add(s.index, 'vision review', s.fixHint);
    return {
        outcome: checks.some((c) => c.verdict === 'fail') ? 'fail' : 'pass',
        regenerate: [...regen.entries()].sort(([a], [b]) => a - b).map(([shot, r]) => ({ shot, ...r })),
    };
}

const ICON: Record<Verdict, string> = { pass: '✅', warn: '⚠️', fail: '❌', skip: '➖' };

export function renderQaMarkdown(r: QaReport): string {
    const head = r.outcome === 'pass' ? '✅ QA passed' : r.outcome === 'fail' ? '❌ QA failed' : '⛔ QA blocked';
    return `# ${head}: ${r.videoId} (${r.label})

Video: ${r.video}
${r.summary}

| | Criterion | Check | Detail |
|---|---|---|---|
${r.checks.map((c) => `| ${ICON[c.verdict]} | ${c.criterion} | ${c.id} | ${c.detail.replace(/\|/g, '/').replace(/\n/g, ' ')} |`).join('\n')}

## Shots to regenerate
${r.regenerate.length ? r.regenerate.map((g) => `- **Shot ${g.shot}**: ${g.reasons.join(', ')}${g.fixHint ? `. Fix: ${g.fixHint}` : ''}`).join('\n') : 'None.'}

Evidence: contact-shot-NN.jpg (frames per shot) and frames/ in this folder. Vision model: ${r.model ?? 'not run'}.
`;
}

/** Stage: QA every selected video's render (or one given file). Never edits the video or the plan. */
export async function qaStage(ctx: RunContext, opts: QaOptions = {}): Promise<QaReport[]> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const mode = opts.mode ?? (ctx.config.render.mode === 'mock' ? 'draft' : ctx.config.render.mode);
    const label = opts.label ?? mode;
    const reports: QaReport[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const rel = `videos/${safeId(ranked.video.id)}`;
        const own = !opts.videoPath;
        const videoPath = opts.videoPath ?? join(ctx.dir, rel, 'render', mode, 'final.mp4');
        const outRel = `${rel}/qa/${label}`;
        const base = { videoId: ranked.video.id, label, video: videoPath, createdAt: new Date().toISOString() };

        // Doctor: is there anything worth checking?
        const missing = [videoPath, opts.shotlistPath ?? join(ctx.dir, rel, 'shotlist.json'), join(ctx.dir, rel, 'breakdown.json')].filter((p) => !existsSync(p));
        let readable = true;
        if (!missing.length) await probe(videoPath).catch(() => (readable = false));
        if (missing.length || !readable) {
            const report: QaReport = { ...base, outcome: 'blocked', checks: [], regenerate: [], summary: missing.length ? `Missing: ${missing.join(', ')}` : 'The video file could not be read.', model: null };
            await writeJson(ctx, `${outRel}/qa.json`, report);
            await writeText(ctx, `${outRel}/qa.md`, renderQaMarkdown(report));
            reports.push(report);
            continue;
        }

        const planned = (opts.shotlistPath ? (JSON.parse(await readFile(opts.shotlistPath, 'utf8')) as StoredShotList) : await readJson<StoredShotList>(ctx, `${rel}/shotlist.json`)).shotList;
        const { breakdown } = await readJson<StoredBreakdown>(ctx, `${rel}/breakdown.json`);
        const manifest = own ? ((await readJson<RenderManifest>(ctx, `${rel}/render/${mode}/manifest.json`).catch(() => null)) ?? null) : null;
        // Render may keep a shot longer than planned so its sound isn't cut; grade the cut that was actually made.
        const list = manifest
            ? { ...planned, shots: planned.shots.map((s) => ({ ...s, durationSeconds: manifest.shots.find((m) => m.index === s.index)?.seconds ?? s.durationSeconds })) }
            : planned;
        const extended = list.shots.filter((s, i) => s.durationSeconds > (planned.shots[i]?.durationSeconds ?? 0) + 0.01);
        const overlays = new Map<number, string>();
        if (own) {
            for (const [i, s] of list.shots.entries()) {
                const png = join(ctx.dir, rel, 'render', mode, `text-${String(i + 1).padStart(2, '0')}.png`);
                if (existsSync(png)) overlays.set(s.index, png);
            }
        }

        const checks = await runDeterministicChecks({ videoPath, shots: list.shots, manifestShots: manifest?.shots, overlays: own ? overlays : undefined });
        if (extended.length) {
            checks.push({ id: 'sound-safe-trim', criterion: 'cutoffs', verdict: 'pass', detail: `kept longer so lines finish: ${extended.map((s, i) => `shot ${s.index} +${(s.durationSeconds - (planned.shots.find((p) => p.index === s.index)?.durationSeconds ?? 0)).toFixed(2)}s`).join(', ')}` });
        }
        let review: VisionReview | null = null;
        let model: string | null = null;
        if (opts.vision !== false && hasSecret('OPENROUTER_API_KEY')) {
            const recordings = (await usableRecordings(ctx.config.product, ctx.log)).length;
            const v = await visionReview(ctx, { videoPath, list, breakdown, product: ctx.config.product, recordingsAvailable: recordings, workDir: join(ctx.dir, outRel) });
            review = v.review;
            model = v.model;
            checks.push(...visionResults(v.review, ctx.config.product.type === 'app'));
            for (const s of list.shots) {
                const frames = v.frames.filter((f) => f.shot === s.index).map((f) => f.path);
                await contactSheet(frames, join(ctx.dir, outRel, `contact-shot-${String(s.index).padStart(2, '0')}.jpg`));
            }
        } else {
            checks.push({ id: 'vision-review', criterion: 'format', verdict: 'skip', detail: opts.vision === false ? 'skipped (--no-vision)' : 'needs OPENROUTER_API_KEY' });
        }

        const { outcome, regenerate } = decide(checks, review);
        const fails = checks.filter((c) => c.verdict === 'fail').map((c) => c.id);
        const report: QaReport = {
            ...base, outcome, checks, regenerate, model,
            summary: review?.summary ?? (fails.length ? `Failed: ${fails.join(', ')}.` : 'All deterministic checks passed; no vision review.'),
        };
        await writeJson(ctx, `${outRel}/qa.json`, report);
        await writeText(ctx, `${outRel}/qa.md`, renderQaMarkdown(report));
        ctx.log.info(`QA ${outcome} for ${ranked.video.id} (${label}): ${fails.length ? `fails: ${fails.join(', ')}` : 'no fails'}${regenerate.length ? `; regenerate shots ${regenerate.map((g) => g.shot).join(', ')}` : ''}`);
        reports.push(report);
    }
    return reports;
}
