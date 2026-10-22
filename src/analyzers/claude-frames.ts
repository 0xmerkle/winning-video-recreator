import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { claudeStructured, type ContentPart } from '../lib/claude.js';
import { hasSecret } from '../lib/env.js';
import { probe } from '../lib/ffmpeg.js';
import { extractFrames } from './frames.js';
import { buildAnalysisContext, ANALYSIS_SYSTEM_PROMPT } from './prompt.js';
import { BreakdownSchema } from './schema.js';
import type { Analyzer } from './types.js';

/**
 * claude-frames: ffmpeg pulls scene-change, hook and interval frames; Claude reads them in order
 * (each preceded by its timestamp) together with the transcript and metrics, and returns the shared
 * Breakdown schema via structured outputs.
 */
export const claudeFramesAnalyzer: Analyzer = {
    name: 'claude-frames',
    available: (input) => Boolean(input.videoPath) && hasSecret('OPENROUTER_API_KEY'),
    async analyze(ctx, input) {
        if (!input.videoPath) throw new Error('claude-frames needs a downloaded video');
        const { maxFrames, frameWidth } = ctx.config.claude;
        const { durationSeconds } = await probe(input.videoPath);
        const frames = await extractFrames(input.videoPath, join(input.workDir, 'frames'), { maxFrames, width: frameWidth });
        ctx.log.info(`claude-frames: ${frames.length} frames for ${input.ranked.video.id}`);

        const content: ContentPart[] = [
            { type: 'text', text: buildAnalysisContext(input.ranked, input.transcript, durationSeconds) },
            { type: 'text', text: `Frames in time order (${frames.length}). Each image is preceded by its timestamp and why it was sampled.` },
        ];
        for (const f of frames) {
            content.push({ type: 'text', text: `t=${f.seconds.toFixed(2)}s (${f.reason})` });
            content.push({ type: 'image', mediaType: 'image/jpeg', base64: (await readFile(f.path)).toString('base64') });
        }
        content.push({ type: 'text', text: 'Return the breakdown now. Shot boundaries should follow the scene-change frames; timestamps in seconds.' });

        const { data, model } = await claudeStructured(ctx, {
            system: ANALYSIS_SYSTEM_PROMPT,
            content,
            schema: BreakdownSchema,
            label: `analyze ${input.ranked.video.id}`,
        });
        return { breakdown: data, model, notes: [`${frames.length} frames`, input.transcript ? 'transcript from subtitles' : 'no transcript; audio inferred from visuals only'] };
    },
};
