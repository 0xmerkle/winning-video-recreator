// TwelveLabs helpers. Pattern adapted from recreate-ads-with-apify/meta-ad-competitor-analysis/src/twelvelabs.ts
// (direct asset upload -> poll until ready -> Pegasus analyze with a JSON schema response format),
// updated to Pegasus 1.6 and with an on-disk asset cache so re-runs do not re-upload.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

import { TwelvelabsApiClient } from 'twelvelabs-js';

import { sleep } from './concurrency.js';
import { getSecret } from './env.js';

const ASSET_POLL_MS = 3_000;
const ASSET_TIMEOUT_MS = 300_000;

export function twelveLabsClient(): TwelvelabsApiClient {
    return new TwelvelabsApiClient({ apiKey: getSecret('TWELVELABS_API_KEY') });
}

async function fileHash(path: string): Promise<string> {
    return createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 16);
}

/** Uploads a local video as a TwelveLabs asset (cached in `<video>.twelvelabs.json`) and waits until ready. */
export async function ensureAsset(client: TwelvelabsApiClient, videoPath: string): Promise<string> {
    const cachePath = `${videoPath}.twelvelabs.json`;
    const hash = await fileHash(videoPath);
    if (existsSync(cachePath)) {
        const cached = JSON.parse(await readFile(cachePath, 'utf8')) as { hash: string; assetId: string };
        if (cached.hash === hash) return cached.assetId;
    }
    const asset = await client.assets.create({ method: 'direct', file: createReadStream(videoPath) });
    if (!asset.id) throw new Error('TwelveLabs asset creation returned no id');
    const deadline = Date.now() + ASSET_TIMEOUT_MS;
    for (;;) {
        const detail = await client.assets.retrieve(asset.id);
        if (detail.status === 'ready') break;
        if (detail.status === 'failed') throw new Error(`TwelveLabs asset ${asset.id} failed processing`);
        if (Date.now() > deadline) throw new Error(`TwelveLabs asset ${asset.id} not ready after ${ASSET_TIMEOUT_MS / 1000}s`);
        await sleep(ASSET_POLL_MS);
    }
    await writeFile(cachePath, JSON.stringify({ hash, assetId: asset.id }));
    return asset.id;
}

export interface PegasusOptions {
    model: 'pegasus1.6' | 'pegasus1.5';
    prompt: string;
    jsonSchema?: Record<string, unknown>;
    maxTokens?: number;
}

export async function pegasusAnalyze(client: TwelvelabsApiClient, assetId: string, opts: PegasusOptions): Promise<string> {
    const result = await client.analyze({
        modelName: opts.model,
        video: { type: 'asset_id', assetId },
        promptV2: { inputText: opts.prompt },
        ...(opts.jsonSchema ? { responseFormat: { type: 'json_schema', jsonSchema: opts.jsonSchema } } : {}),
        maxTokens: opts.maxTokens ?? 8192,
    });
    if (!result.data) throw new Error(`Pegasus returned no text for asset ${assetId}`);
    return result.data;
}
