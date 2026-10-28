/**
 * Vision review: Claude looks at frames from each shot of the rendered video, next to the original's breakdown
 * and the shot plan, and grades the criteria a script can't measure (format match, app shown, plan fidelity
 * including mood, presenter consistency, text over faces, AI artifacts).
 */
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import type { Breakdown } from '../analyzers/schema.js';
import type { Product } from '../config.js';
import { claudeStructured, type ContentPart } from '../lib/claude.js';
import { ffmpeg } from '../lib/ffmpeg.js';
import type { ShotList } from '../recreate/schema.js';
import type { RunContext } from '../run.js';
import { shotSpans, spokenLine } from './checks.js';

const VerdictSchema = z.enum(['pass', 'warn', 'fail']);

const Graded = z.object({
    verdict: VerdictSchema,
    evidence: z.string().describe('What you saw that decides the verdict, citing shot numbers and timestamps'),
});

export const VisionReviewSchema = z.object({
    formatMatch: Graded.describe("Does the video use the ORIGINAL's format: same hook pattern, beat order, pacing and shot composition, new words and new presenter?"),
    appShown: Graded.describe('For an app product: is the real app interface visible and legible on screen? A phone with a glowing blank screen, an icon, or invented UI is a fail.'),
    presenterConsistency: Graded.describe('Is the presenter recognisably the same person (face, hair, wardrobe) in every presenter shot?'),
    shots: z.array(
        z.object({
            index: z.number().int(),
            followsPlan: VerdictSchema.describe("Does the shot show the planned subject, action and setting?"),
            moodMatches: VerdictSchema.describe("Does the presenter's expression and energy match the shot's delivery (or the default voice when it has none)? A calm/deadpan shot with screaming is a fail."),
            textPlacement: VerdictSchema.describe('Burned-in text: readable and NOT covering a face. pass when the shot has no text.'),
            artifacts: z.array(z.string()).describe('Generation defects only: warped hands or faces, extra fingers, melting or merging objects, a face or setting that changes mid-shot, garbled text painted into the scene, stray logos. NOT a missing app screen (that is appShown) and NOT caption placement (that is textPlacement). Empty if none.'),
            artifactSeverity: z.enum(['none', 'minor', 'serious']).describe('serious = a viewer would notice at phone size (six fingers, a face changing mid-shot, a visible logo); minor = only on close inspection'),
            evidence: z.string(),
            regenerate: z.boolean().describe('True when this shot should be re-made (any fail in this shot, or a serious artifact)'),
            fixHint: z.string().describe('If regenerate: what to change in the shot prompt. Empty otherwise.'),
        }),
    ),
    summary: z.string().describe('Two sentences: the overall verdict and the single most important fix'),
});
export type VisionReview = z.infer<typeof VisionReviewSchema>;

export const VISION_SYSTEM_PROMPT = `You are the quality gate for short-form videos made by recreating a winning video's FORMAT for our product. Grade strictly against the evidence in the frames: you are protecting the account from posting weak or broken videos.

Rules:
- Grade what is visible in the frames, not what the plan intended. If the plan says "calm" and the frames show screaming, that is a fail.
- Never pass something to be kind. If you can't tell from the frames, use warn and say why.
- Burned-in text was added in post and is part of the video: judge whether it covers a face.
- The presenter is meant to be a NEW person; judge consistency between our own shots, not similarity to the original creator.
- For an app product, "the app is shown" means a legible, real-looking app screen. A phone held up with a blank or glowing screen, or only the app icon, does not count.
- Report each problem under ONE criterion: a blank phone or missing app UI goes in appShown, caption placement in textPlacement, the wrong mood in moodMatches. artifacts is only for generation defects.
- Keep evidence concrete: "shot 2, t=16.1s: mouth wide open, eyes shut, screaming" beats "mood seems off".`;

async function framesForShots(videoPath: string, list: ShotList, outDir: string, width: number) {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const frames: { shot: number; t: number; path: string }[] = [];
    for (const span of shotSpans(list.shots)) {
        const len = span.end - span.start;
        const points = len < 1.5 ? [0.5] : [0.15, 0.5, 0.85];
        for (const p of points) {
            const t = span.start + len * p;
            const path = join(outDir, `shot-${String(span.index).padStart(2, '0')}-${t.toFixed(1)}.jpg`);
            await ffmpeg(['-ss', t.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '4', path], { allowFail: true });
            frames.push({ shot: span.index, t, path });
        }
    }
    return frames;
}

/** One image per shot: its frames side by side (evidence for the report). Frames share a size, so tile works. */
export async function contactSheet(framePaths: string[], out: string): Promise<void> {
    if (!framePaths.length) return;
    const list = join(out + '.txt');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(list, framePaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `scale=240:-2,tile=${framePaths.length}x1`, '-frames:v', '1', '-q:v', '4', out], { allowFail: true });
    await rm(list, { force: true });
}

export async function visionReview(
    ctx: RunContext,
    input: { videoPath: string; list: ShotList; breakdown: Breakdown; product: Product; recordingsAvailable: number; workDir: string },
): Promise<{ review: VisionReview; frames: { shot: number; t: number; path: string }[]; model: string }> {
    const frames = await framesForShots(input.videoPath, input.list, join(input.workDir, 'frames'), 432);
    const plan = input.list.shots.map((s) => ({
        index: s.index, beat: s.beat, seconds: s.durationSeconds, subject: s.subject, action: s.action, setting: s.setting,
        delivery: s.delivery || `(default) ${input.list.presenter.voice}`, line: spokenLine(s), onScreenText: s.onScreenText,
        realScreenRecording: s.screenRecording || null, usesPresenter: s.usesPresenter,
    }));
    const original = {
        format: input.breakdown.format, summary: input.breakdown.summary, hook: input.breakdown.hook,
        pacing: input.breakdown.pacing, beats: input.breakdown.beats.map((b) => ({ label: b.label, seconds: `${b.startSeconds}-${b.endSeconds}`, description: b.description })),
        shots: input.breakdown.shots.map((s) => ({ index: s.index, seconds: `${s.startSeconds}-${s.endSeconds}`, framing: s.framing, action: s.action, onScreenText: s.onScreenText })),
    };
    const content: ContentPart[] = [
        { type: 'text', text: `Product: ${input.product.name} (${input.product.type}). ${input.product.description}\nReal app screen recordings available to the pipeline: ${input.recordingsAvailable}.` },
        { type: 'text', text: `The ORIGINAL video's breakdown (the format to match):\n${JSON.stringify(original)}` },
        { type: 'text', text: `OUR plan: "${input.list.title}". Concept: ${input.list.concept}\nPresenter: ${input.list.presenter.description}\nShots:\n${JSON.stringify(plan)}` },
        { type: 'text', text: `Frames from OUR rendered video, ${frames.length} in time order, each labelled with its shot and timestamp. Text you see on frames was burned in during editing.` },
    ];
    for (const f of frames) {
        content.push({ type: 'text', text: `shot ${f.shot}, t=${f.t.toFixed(1)}s` });
        content.push({ type: 'image', mediaType: 'image/jpeg', base64: (await readFile(f.path)).toString('base64') });
    }
    content.push({ type: 'text', text: 'Grade the video now. One entry in shots per planned shot, in order.' });
    const { data, model } = await claudeStructured(ctx, { system: VISION_SYSTEM_PROMPT, content, schema: VisionReviewSchema, label: 'qa vision review' });
    return { review: data, frames, model };
}
