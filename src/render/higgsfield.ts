/**
 * Minimal Higgsfield API client (https://docs.higgsfield.ai).
 *  - Auth: `Authorization: Key <HF_API_KEY>`, where HF_API_KEY is "<key id>:<key secret>"
 *  - Submit: POST https://api.higgsfield.ai/<model path>  -> { status: "queued", request_id, status_url, cancel_url }
 *  - Poll:   GET status_url -> queued | in_progress | completed | failed | nsfw | canceled
 *            completed video: { video: { url } }, image: { images: [{ url }] }
 *  - Cancel: POST cancel_url (202; 400 once processing started)
 *  - Estimate: POST /estimate/<model path> with the same body -> { credits, usd }
 *  - Uploads: POST /files/generate-upload-url { content_type } -> PUT the file to upload_url, use public_url
 * Retries: 5xx and network errors with backoff + jitter; submissions reuse one Idempotency-Key.
 * "Maximum number of concurrent requests" (400) waits and retries.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

import { backoffMs, sleep } from '../lib/concurrency.js';
import { getSecret } from '../lib/env.js';

export const HF_BASE = 'https://api.higgsfield.ai';

export type HfStatus = 'queued' | 'in_progress' | 'completed' | 'failed' | 'nsfw' | 'canceled';

export interface HfRequestHandle {
    request_id: string;
    status: HfStatus;
    status_url: string;
    cancel_url: string;
}

export interface HfStatusResponse {
    request_id: string;
    status: HfStatus;
    video?: { url: string };
    images?: { url: string }[];
    error?: string;
}

export class HiggsfieldError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly retryable: boolean,
    ) {
        super(message);
    }
}

export interface HiggsfieldClientOptions {
    apiKey?: string;
    baseUrl?: string;
    maxRetries?: number;
}

/** USD per second for the request's resolution, read from a text pricing description; null if it can't be read. */
export function priceFromDescription(description: string | undefined, body: Record<string, unknown>): number | null {
    if (!description || typeof body.resolution !== 'string' || !Number.isFinite(Number(body.duration))) return null;
    const match = description.match(new RegExp(`${body.resolution}\\s*\\$(\\d+(?:\\.\\d+)?)`));
    return match ? Number(match[1]) : null;
}

export class HiggsfieldClient {
    private readonly auth: string;
    private readonly base: string;
    private readonly maxRetries: number;

    constructor(opts: HiggsfieldClientOptions = {}) {
        const apiKey = opts.apiKey ?? getSecret('HF_API_KEY');
        if (!apiKey.includes(':')) {
            throw new Error('HF_API_KEY must be "<key id>:<key secret>" (both values from console.higgsfield.ai joined by a colon). The key id alone returns 401.');
        }
        this.auth = `Key ${apiKey}`;
        // HF_BASE_URL exists for tests against a local fake server.
        this.base = opts.baseUrl ?? process.env.HF_BASE_URL ?? HF_BASE;
        this.maxRetries = opts.maxRetries ?? 5;
    }

    private async request<T>(method: 'GET' | 'POST', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
        let attempt = 0;
        for (;;) {
            let res: Response;
            try {
                res = await fetch(url, {
                    method,
                    headers: { Authorization: this.auth, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
                    body: body !== undefined ? JSON.stringify(body) : undefined,
                    signal: AbortSignal.timeout(60_000),
                });
            } catch (error) {
                if (attempt++ >= this.maxRetries) throw error;
                await sleep(backoffMs(attempt));
                continue;
            }
            if (res.ok) {
                const text = await res.text();
                return (text ? JSON.parse(text) : {}) as T;
            }
            const detail = await res.text().catch(() => '');
            const concurrency = res.status === 400 && /concurrent/i.test(detail);
            const retryable = res.status >= 500 || res.status === 423 || concurrency;
            if (retryable && attempt++ < this.maxRetries + (concurrency ? 20 : 0)) {
                await sleep(concurrency ? 10_000 + backoffMs(1) : backoffMs(attempt));
                continue;
            }
            const correlation = res.headers.get('x-correlation-id');
            throw new HiggsfieldError(`Higgsfield ${method} ${new URL(url).pathname} -> ${res.status}: ${detail.slice(0, 300)}${correlation ? ` (correlation ${correlation})` : ''}`, res.status, retryable);
        }
    }

    /** Submit a generation. Pass the same idempotencyKey when retrying the same logical request. */
    submit(modelPath: string, body: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<HfRequestHandle> {
        return this.request<HfRequestHandle>('POST', `${this.base}/${modelPath.replace(/^\//, '')}`, body, { 'Idempotency-Key': idempotencyKey });
    }

    status(handleOrUrl: HfRequestHandle | string): Promise<HfStatusResponse> {
        const url = typeof handleOrUrl === 'string' ? handleOrUrl : handleOrUrl.status_url;
        return this.request<HfStatusResponse>('GET', url);
    }

    async cancel(handle: HfRequestHandle): Promise<boolean> {
        try {
            await this.request('POST', handle.cancel_url);
            return true;
        } catch {
            return false;
        }
    }

    /** Price check for a request body. Returns null if the endpoint is unavailable for this model/account. */
    async estimate(modelPath: string, body: Record<string, unknown>): Promise<{ usd: number; credits: number } | null> {
        try {
            const r = await this.request<{ usd?: string | number; credits?: string | number; type?: string; pricing_description?: string }>('POST', `${this.base}/estimate/${modelPath.replace(/^\//, '')}`, body);
            const usd = Number(r.usd);
            if (Number.isFinite(usd)) return { usd, credits: Number(r.credits ?? 0) };
            // Some models (e.g. Wan 3.0) answer with a text price list instead of a number:
            // "Priced per generated second by resolution: 480p $0.05, 720p $0.10, or 1080p $0.20."
            const perSecond = priceFromDescription(r.pricing_description, body);
            return perSecond === null ? null : { usd: perSecond * Number(body.duration), credits: 0 };
        } catch {
            return null;
        }
    }

    /** Polls until a terminal status. On timeout it tries to cancel (works only while still queued). */
    async wait(handle: HfRequestHandle, opts: { pollMs: number; timeoutMs: number; onStatus?: (s: HfStatus) => void }): Promise<HfStatusResponse> {
        const deadline = Date.now() + opts.timeoutMs;
        let last: HfStatus | null = null;
        for (;;) {
            const s = await this.status(handle);
            if (s.status !== last) opts.onStatus?.(s.status);
            last = s.status;
            if (s.status === 'completed' || s.status === 'failed' || s.status === 'nsfw' || s.status === 'canceled') return s;
            if (Date.now() > deadline) {
                await this.cancel(handle);
                throw new HiggsfieldError(`Request ${handle.request_id} timed out after ${opts.timeoutMs / 1000}s (last status ${s.status})`, 0, false);
            }
            await sleep(opts.pollMs);
        }
    }

    /** Uploads a local image/video so it can be passed as image_url / image_urls / video_url. */
    async uploadFile(path: string): Promise<string> {
        const types: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.wav': 'audio/wav' };
        const contentType = types[extname(path).toLowerCase()];
        if (!contentType) throw new Error(`Unsupported upload type: ${path}`);
        const slot = await this.request<{ public_url: string; upload_url: string; upload_headers?: Record<string, string> }>('POST', `${this.base}/files/generate-upload-url`, { content_type: contentType });
        // The presigned storage URL must not receive Higgsfield credentials.
        const put = await fetch(slot.upload_url, { method: 'PUT', headers: slot.upload_headers ?? { 'Content-Type': contentType }, body: await readFile(path) });
        if (!put.ok) throw new Error(`Upload to presigned URL failed (${put.status})`);
        return slot.public_url;
    }
}
