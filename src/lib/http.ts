import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { backoffMs, sleep } from './concurrency.js';

export interface DownloadOptions {
    headers?: Record<string, string>;
    retries?: number;
    timeoutMs?: number;
}

/** Streams a URL to disk with retries on network errors and 5xx/429. Writes atomically via a .part file. */
export async function downloadFile(url: string, path: string, opts: DownloadOptions = {}): Promise<{ bytes: number }> {
    const retries = opts.retries ?? 3;
    await mkdir(dirname(path), { recursive: true });
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await fetch(url, { headers: opts.headers, signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000), redirect: 'follow' });
            if (!res.ok || !res.body) {
                const retryable = res.status === 429 || res.status >= 500;
                const err = new Error(`Download failed (${res.status} ${res.statusText}) for ${new URL(url).host}`);
                if (!retryable) throw Object.assign(err, { permanent: true });
                throw err;
            }
            const tmp = `${path}.part`;
            await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(tmp));
            await rename(tmp, path);
            return { bytes: (await stat(path)).size };
        } catch (error) {
            lastError = error;
            if ((error as { permanent?: boolean }).permanent || attempt === retries) break;
            await sleep(backoffMs(attempt));
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchText(url: string, headers?: Record<string, string>): Promise<string> {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`GET failed (${res.status}) for ${new URL(url).host}`);
    return res.text();
}

/** Adds the Apify token when the URL points at the Apify API (storage records from scraper runs). */
export function apifyAuthHeaders(url: string): Record<string, string> | undefined {
    const token = process.env.APIFY_TOKEN;
    if (!token) return undefined;
    try {
        return new URL(url).host === 'api.apify.com' ? { Authorization: `Bearer ${token}` } : undefined;
    } catch {
        return undefined;
    }
}
