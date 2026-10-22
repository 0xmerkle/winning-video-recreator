#!/usr/bin/env node
/**
 * TwelveLabs tool for Claude Code (or a human) to call directly.
 *
 *   npm run tl -- analyze --file runs/<id>/download/<video>.mp4 [--out breakdown.json] [--model pegasus1.6]
 *       Full breakdown in the pipeline's shared schema (JSON on stdout or --out).
 *   npm run tl -- ask --file <video.mp4> --prompt "What exactly is on screen in the first 3 seconds?"
 *       Free-form question about one video (Pegasus watches and listens).
 *
 * The asset id is cached next to the video (<file>.twelvelabs.json) so repeated calls do not re-upload.
 * Reads TWELVELABS_API_KEY from .env.local / env. Prints no secrets.
 */
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { ANALYSIS_SYSTEM_PROMPT } from '../analyzers/prompt.js';
import { BreakdownSchema } from '../analyzers/schema.js';
import { breakdownJsonSchema } from '../analyzers/twelvelabs.js';
import { loadEnv } from '../lib/env.js';
import { extractJsonObject } from '../lib/json.js';
import { ensureAsset, pegasusAnalyze, twelveLabsClient } from '../lib/twelvelabs.js';

async function main() {
    loadEnv();
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            file: { type: 'string' },
            prompt: { type: 'string' },
            out: { type: 'string' },
            model: { type: 'string', default: 'pegasus1.6' },
            context: { type: 'string', default: '' },
        },
    });
    const cmd = positionals[0];
    if (!cmd || !values.file || !['analyze', 'ask'].includes(cmd)) {
        console.error('Usage: npm run tl -- analyze|ask --file <video.mp4> [--prompt "..."] [--out file.json] [--context "caption/metrics"]');
        process.exitCode = 1;
        return;
    }
    const model = values.model === 'pegasus1.5' ? 'pegasus1.5' : 'pegasus1.6';
    const client = twelveLabsClient();
    const assetId = await ensureAsset(client, values.file);
    if (cmd === 'ask') {
        if (!values.prompt) throw new Error('ask needs --prompt');
        const text = await pegasusAnalyze(client, assetId, { model, prompt: values.prompt, maxTokens: 4096 });
        if (values.out) await writeFile(values.out, text);
        console.log(text);
        return;
    }
    const prompt = `${ANALYSIS_SYSTEM_PROMPT}\n\n${values.context}\n\nWatch and listen to the whole video, then return the breakdown as JSON matching the schema.`;
    const text = await pegasusAnalyze(client, assetId, { model, prompt, jsonSchema: breakdownJsonSchema() });
    const parsed = BreakdownSchema.safeParse(extractJsonObject(text));
    const output = parsed.success ? { ok: true, assetId, breakdown: parsed.data } : { ok: false, assetId, issues: parsed.error.issues.slice(0, 10), raw: text };
    const json = JSON.stringify(output, null, 2);
    if (values.out) await writeFile(values.out, json);
    console.log(json);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
