import { z } from 'zod';

import { hasSecret } from '../lib/env.js';
import { extractJsonObject } from '../lib/json.js';
import { ensureAsset, pegasusAnalyze, twelveLabsClient } from '../lib/twelvelabs.js';
import { addCost } from '../run.js';
import { buildAnalysisContext, ANALYSIS_SYSTEM_PROMPT } from './prompt.js';
import { BreakdownSchema } from './schema.js';
import type { Analyzer } from './types.js';

/** JSON Schema for Pegasus' response_format, generated from the shared Zod schema. */
export const breakdownJsonSchema = () => z.toJSONSchema(BreakdownSchema, { target: 'draft-7' }) as Record<string, unknown>;

/**
 * twelvelabs: uploads the video as an asset and asks Pegasus (which watches and listens to the video
 * natively, so it can hear the voiceover even without subtitles) for the shared Breakdown schema.
 */
export const twelveLabsAnalyzer: Analyzer = {
    name: 'twelvelabs',
    available: (input) => Boolean(input.videoPath) && hasSecret('TWELVELABS_API_KEY'),
    async analyze(ctx, input) {
        if (!input.videoPath) throw new Error('twelvelabs needs a downloaded video');
        const client = twelveLabsClient();
        const assetId = await ensureAsset(client, input.videoPath);
        const prompt = `${ANALYSIS_SYSTEM_PROMPT}\n\n${buildAnalysisContext(input.ranked, input.transcript, input.ranked.video.durationSeconds)}\n\nWatch and listen to the whole video, then return the breakdown as JSON matching the schema.`;
        const text = await pegasusAnalyze(client, assetId, { model: ctx.config.twelvelabs.model, prompt, jsonSchema: breakdownJsonSchema() });
        // Pegasus pricing is per video-minute; we log a rough estimate (~$0.05/min analyze+upload) for the ledger.
        await addCost(ctx, { service: 'twelvelabs', item: `analyze ${input.ranked.video.id}`, usd: 0.05 * Math.max(1, (input.ranked.video.durationSeconds ?? 60) / 60), estimated: true });
        const parsed = BreakdownSchema.safeParse(extractJsonObject(text));
        if (!parsed.success) throw new Error(`Pegasus output did not match the breakdown schema: ${parsed.error.issues.slice(0, 5).map((i) => i.path.join('.')).join(', ')}`);
        return { breakdown: parsed.data, model: ctx.config.twelvelabs.model, notes: [`TwelveLabs asset ${assetId}`] };
    },
};
