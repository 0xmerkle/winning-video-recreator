import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * State that outlives a single run: which videos were already recreated for which product. Kept outside
 * runs/ so deleting old runs doesn't make the pipeline pay for the same videos again.
 */
export const STATE_ROOT = 'state';

export interface RecreatedEntry {
    videoId: string;
    product: string;
    runId: string;
    mode: string;
    final: string;
    at: string;
}

const recreatedPath = (root: string) => join(root, 'recreated.json');

/** One video can be recreated once per product; the same video for a different product is new work. */
export const recreatedKey = (product: string, videoId: string) => `${product.trim().toLowerCase()}::${videoId}`;

export async function readRecreated(root = STATE_ROOT): Promise<Record<string, RecreatedEntry>> {
    const path = recreatedPath(root);
    return existsSync(path) ? (JSON.parse(await readFile(path, 'utf8')) as Record<string, RecreatedEntry>) : {};
}

export async function markRecreated(entry: Omit<RecreatedEntry, 'at'>, root = STATE_ROOT): Promise<void> {
    const all = await readRecreated(root);
    all[recreatedKey(entry.product, entry.videoId)] = { ...entry, at: new Date().toISOString() };
    const path = recreatedPath(root);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(all, null, 2)}\n`);
}
