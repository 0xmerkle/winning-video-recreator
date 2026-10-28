/**
 * Minimal Sume API client (https://www.sume.com/docs, checked 2026-10-28).
 *  - Auth: `Authorization: Bearer <SUME_API_KEY>`
 *  - Submit: POST /v1/video-router/generate or /v1/image-router/generate { model, prompt, ... } -> 202 { data: { job, status_url, result_url } }
 *  - Poll:   GET status_url -> { terminal, sume_status: queued | processing | completed | failed | canceled, next_poll_after_seconds }
 *  - Result: GET result_url -> { result: { artifacts: [{ url, type }] } }; a failed job answers 409 job_failed with the reason
 *  - Uploads: POST /v1/files/generate-upload-url { content_type, size_bytes } -> PUT the bytes with upload_headers, use public_url
 * Failed and canceled jobs are refunded. There is no price-estimate endpoint, so prices come from the config table.
 * Retries: network errors, 5xx and 429 (queue_full / rate_limited), honoring retry_after_seconds. Submissions reuse one
 * Idempotency-Key, so a retry returns the same job instead of a second charge.
 */
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';

import { backoffMs, sleep } from '../lib/concurrency.js';
import { getSecret } from '../lib/env.js';

const SUME_BASE = 'https://api.sume.com';

export class SumeError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code: string | null,
    ) {
        super(message);
    }
}

interface SumeErrorBody {
    error?: { code?: string; message?: string; retryable?: boolean; retry_after_seconds?: number | null };
}

export interface SumeJobHandle {
    jobId: string;
    statusUrl: string;
    resultUrl: string;
}

export interface SumeJobResult {
    status: 'completed' | 'failed' | 'canceled' | 'timeout';
    url?: string;
    error?: string;
    jobId: string;
}

export class SumeClient {
    private readonly auth: string;
    private readonly base: string;
    private readonly maxRetries: number;

    constructor(opts: { apiKey?: string; baseUrl?: string; maxRetries?: number } = {}) {
        this.auth = `Bearer ${opts.apiKey ?? getSecret('SUME_API_KEY')}`;
        // SUME_BASE_URL exists for tests against a local fake server.
        this.base = opts.baseUrl ?? process.env.SUME_BASE_URL ?? SUME_BASE;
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
            const text = await res.text();
            if (res.ok) return ((text ? JSON.parse(text) : {}) as { data: T }).data;
            let parsed: SumeErrorBody = {};
            try {
                parsed = JSON.parse(text) as SumeErrorBody;
            } catch {
                // non-JSON error body
            }
            const retryAfter = parsed.error?.retry_after_seconds ?? Number(res.headers.get('retry-after') ?? NaN);
            const retryable = res.status === 429 || res.status >= 500 || parsed.error?.retryable === true;
            // queue_full means our own jobs are still running: wait as long as it takes them to finish.
            const queueFull = parsed.error?.code === 'queue_full';
            if (retryable && attempt++ < this.maxRetries + (queueFull ? 30 : 0)) {
                await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : queueFull ? 10_000 : backoffMs(attempt));
                continue;
            }
            const code = parsed.error?.code ?? null;
            throw new SumeError(`Sume ${method} ${new URL(url).pathname} -> ${res.status}${code ? ` ${code}` : ''}: ${(parsed.error?.message ?? text).slice(0, 300)}`, res.status, code);
        }
    }

    private async submit(router: 'video-router' | 'image-router', body: Record<string, unknown>, idempotencyKey: string): Promise<SumeJobHandle> {
        const data = await this.request<{ job: { id: string }; status_url: string; result_url: string }>('POST', `${this.base}/v1/${router}/generate`, body, { 'Idempotency-Key': idempotencyKey });
        return { jobId: data.job.id, statusUrl: data.status_url, resultUrl: data.result_url };
    }

    submitVideo(body: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<SumeJobHandle> {
        return this.submit('video-router', body, idempotencyKey);
    }

    submitImage(body: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<SumeJobHandle> {
        return this.submit('image-router', body, idempotencyKey);
    }

    /**
     * Polls until the job ends, then reads its first artifact. On our own deadline it returns "timeout" without
     * canceling: the job keeps running and can be checked later, while resubmitting would charge again.
     */
    async wait(handle: SumeJobHandle, opts: { pollMs: number; timeoutMs: number; onStatus?: (s: string) => void }): Promise<SumeJobResult> {
        const deadline = Date.now() + opts.timeoutMs;
        let last = '';
        for (;;) {
            const s = await this.request<{ sume_status: string; terminal: boolean; next_poll_after_seconds: number | null }>('GET', handle.statusUrl);
            if (s.sume_status !== last) {
                last = s.sume_status;
                opts.onStatus?.(last);
            }
            if (s.terminal) break;
            if (Date.now() > deadline) return { status: 'timeout', jobId: handle.jobId, error: `still ${last} after ${Math.round(opts.timeoutMs / 1000)}s` };
            await sleep(Math.max(opts.pollMs, (s.next_poll_after_seconds ?? 2) * 1000));
        }
        try {
            const r = await this.request<{ result: { artifacts: { url: string; type: string }[] } }>('GET', handle.resultUrl);
            const url = r.result?.artifacts?.[0]?.url;
            return url ? { status: 'completed', url, jobId: handle.jobId } : { status: 'failed', jobId: handle.jobId, error: 'completed without an artifact' };
        } catch (error) {
            const canceled = error instanceof SumeError && error.code === 'job_canceled';
            return { status: canceled ? 'canceled' : 'failed', jobId: handle.jobId, error: String(error instanceof Error ? error.message : error) };
        }
    }

    /** Uploads a local file and returns its public URL for use as a model input. */
    async uploadFile(path: string): Promise<string> {
        const types: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
        const contentType = types[extname(path).toLowerCase()];
        if (!contentType) throw new Error(`Unsupported upload type: ${path}`);
        const size = (await stat(path)).size;
        const slot = await this.request<{ public_url: string; upload_url: string; upload_headers?: Record<string, string> }>('POST', `${this.base}/v1/files/generate-upload-url`, {
            content_type: contentType,
            size_bytes: size,
            filename: basename(path),
        });
        // The presigned storage URL must not receive the API key.
        const put = await fetch(slot.upload_url, { method: 'PUT', headers: slot.upload_headers ?? { 'content-type': contentType, 'content-length': String(size) }, body: await readFile(path) });
        if (!put.ok) throw new Error(`Upload to presigned URL failed (${put.status})`);
        return slot.public_url;
    }
}
