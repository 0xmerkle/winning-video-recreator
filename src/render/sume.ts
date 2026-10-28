/**
 * Minimal Sume API client (https://docs.sume.com), shaped like HiggsfieldClient so the render stage can use either.
 *  - Auth: `Authorization: Bearer <SUME_API_KEY>`
 *  - Submit: POST /v1/video-router/generate or /v1/image-router/generate { model, prompt, ..., mode: "async" }
 *            -> 202 job envelope (request_id / id, status_url, result_url). Idempotency-Key makes retries safe.
 *  - Poll:   GET /v1/jobs/{id}/status -> sume_status queued | processing | completed | failed | canceled, terminal
 *  - Result: GET /v1/jobs/{id}/result -> { result: { artifacts: [{ url, type }] } } (public media.sume.com URLs)
 *  - Estimate: POST /v1/open/estimate { model, input } (best effort; the render stage falls back to the price table)
 *  - Inputs must be public HTTPS URLs; there is no upload API, so local files can't be references.
 * Every response is wrapped as { data: {...} }; request() unwraps it.
 * Model paths used by models.ts: "sume/video/<catalog id>" and "sume/image/<catalog id>".
 */
import { randomUUID } from 'node:crypto';

import { backoffMs, sleep } from '../lib/concurrency.js';
import { getSecret } from '../lib/env.js';
import type { HfRequestHandle, HfStatus, HfStatusResponse } from './higgsfield.js';

export const SUME_BASE = 'https://api.sume.com';

export class SumeError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly retryable: boolean,
    ) {
        super(message);
    }
}

interface SumeEnvelope {
    id?: string;
    request_id?: string;
    job_id?: string;
    job?: { id?: string };
    status_url?: string;
    sume_status?: string;
    status?: string;
    terminal?: boolean;
    error?: { message?: string; code?: string } | string;
}

const STATUS: Record<string, HfStatus> = {
    queued: 'queued', in_queue: 'queued', processing: 'in_progress', in_progress: 'in_progress',
    completed: 'completed', failed: 'failed', canceled: 'canceled', cancelled: 'canceled',
};

export function mapSumeStatus(s: SumeEnvelope): HfStatus {
    return STATUS[String(s.sume_status ?? s.status ?? '').toLowerCase()] ?? 'in_progress';
}

/** Splits "sume/video/wan-3.0" into the generate route and the catalog model id. */
export function sumeRoute(modelPath: string): { route: string; model: string } {
    const m = modelPath.match(/^sume\/(video|image)\/(.+)$/);
    if (!m) throw new Error(`Not a Sume model path: ${modelPath}`);
    return { route: m[1] === 'video' ? '/v1/video-router/generate' : '/v1/image-router/generate', model: m[2] as string };
}

/** Reads a USD amount from an estimate response, whatever shape it comes in. */
export function usdFromEstimate(r: Record<string, unknown>): number | null {
    const data = (r.data as Record<string, unknown> | undefined) ?? r;
    for (const key of ['usd', 'estimated_usd', 'cost_usd', 'total_usd', 'price_usd']) {
        const v = Number(data[key]);
        if (data[key] !== undefined && Number.isFinite(v)) return v;
    }
    for (const key of ['usd_micros', 'estimated_usd_micros', 'cost_usd_micros', 'total_usd_micros']) {
        const v = Number(data[key]);
        if (data[key] !== undefined && Number.isFinite(v)) return v / 1_000_000;
    }
    return null;
}

/** Image URLs from an Images API reply or job result, whatever wrapper they come in ({data:[{url}]}, {result:{artifacts}}, ...). */
export function imageUrls(r: unknown): string[] {
    const out: string[] = [];
    const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') {
            const o = v as Record<string, unknown>;
            const type = String(o.type ?? o.media_type ?? o.content_type ?? '');
            if (typeof o.url === 'string' && /^https:\/\//.test(o.url) && (!type || type.startsWith('image'))) out.push(o.url);
            for (const [k, x] of Object.entries(o)) if (k !== 'url' && k !== 'status_url' && k !== 'result_url') walk(x);
        }
    };
    walk(r);
    return [...new Set(out)];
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

    private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
        const url = path.startsWith('http') ? path : `${this.base}${path}`;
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
                const json = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
                // Every Sume response is wrapped as { data: {...} }.
                return (json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : json) as T;
            }
            const detail = await res.text().catch(() => '');
            // Over the concurrency limit Sume refuses (429); 5xx are transient. Both retry with the same Idempotency-Key.
            const retryable = res.status >= 500 || res.status === 429;
            if (retryable && attempt++ < this.maxRetries + (res.status === 429 ? 20 : 0)) {
                const after = Number(res.headers.get('retry-after'));
                await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : res.status === 429 ? 10_000 : backoffMs(attempt));
                continue;
            }
            throw new SumeError(`Sume ${method} ${new URL(url).pathname} -> ${res.status}: ${detail.slice(0, 300)}`, res.status, retryable);
        }
    }

    async submit(modelPath: string, body: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<HfRequestHandle> {
        const { route } = sumeRoute(modelPath);
        const r = await this.request<SumeEnvelope>('POST', route, { ...body, mode: 'async' }, { 'Idempotency-Key': idempotencyKey.slice(0, 200) });
        const id = r.request_id ?? r.job_id ?? r.id ?? r.job?.id;
        if (!id) throw new SumeError(`Sume ${route} returned no job id`, 0, false);
        return { request_id: id, status: mapSumeStatus(r), status_url: r.status_url ?? `${this.base}/v1/jobs/${id}/status`, cancel_url: `${this.base}/v1/jobs/${id}/cancel` };
    }

    async status(handle: HfRequestHandle): Promise<HfStatusResponse> {
        const s = await this.request<SumeEnvelope>('GET', `/v1/jobs/${handle.request_id}/status`);
        const status = mapSumeStatus(s);
        if (status === 'failed' || status === 'canceled') {
            const err = typeof s.error === 'string' ? s.error : s.error?.message ?? s.error?.code;
            return { request_id: handle.request_id, status, error: err };
        }
        if (status !== 'completed') return { request_id: handle.request_id, status };
        const r = await this.request<{ result?: { artifacts?: { url: string; type?: string; content_type?: string }[] } }>('GET', `/v1/jobs/${handle.request_id}/result`);
        const artifacts = r.result?.artifacts ?? [];
        const video = artifacts.find((a) => a.type === 'video' || a.content_type?.startsWith('video/'));
        const images = artifacts.filter((a) => a.type === 'image' || a.content_type?.startsWith('image/')).map((a) => ({ url: a.url }));
        return { request_id: handle.request_id, status, video: video ? { url: video.url } : undefined, images };
    }

    async cancel(handle: HfRequestHandle): Promise<boolean> {
        try {
            await this.request('POST', `/v1/jobs/${handle.request_id}/cancel`);
            return true;
        } catch {
            return false;
        }
    }

    async estimate(modelPath: string, body: Record<string, unknown>): Promise<{ usd: number; credits: number } | null> {
        try {
            const { model } = sumeRoute(modelPath);
            const { model: _m, mode: _mode, ...input } = body;
            const usd = usdFromEstimate(await this.request<Record<string, unknown>>('POST', '/v1/open/estimate', { model, input }));
            return usd === null ? null : { usd, credits: 0 };
        } catch {
            return null;
        }
    }

    async wait(handle: HfRequestHandle, opts: { pollMs: number; timeoutMs: number; onStatus?: (s: HfStatus) => void }): Promise<HfStatusResponse> {
        const deadline = Date.now() + opts.timeoutMs;
        let last: HfStatus | null = null;
        for (;;) {
            const s = await this.status(handle);
            if (s.status !== last) opts.onStatus?.(s.status);
            last = s.status;
            if (s.status === 'completed' || s.status === 'failed' || s.status === 'canceled') return s;
            if (Date.now() > deadline) {
                await this.cancel(handle);
                throw new SumeError(`Job ${handle.request_id} timed out after ${opts.timeoutMs / 1000}s (last status ${s.status})`, 0, false);
            }
            await sleep(opts.pollMs);
        }
    }

    /**
     * One image through the Image Router (the route our model-API key may call; POST /v1/images needs another key
     * type and answers 403 open_key_route_not_allowed). References go in image_urls, public HTTPS only
     * (https://docs.sume.com/models/image.md). The result comes back as job artifacts. The Idempotency-Key makes
     * a retry return the same job instead of paying twice.
     */
    async image(body: { model: string; prompt: string; aspect_ratio: string; resolution?: string; references?: string[] }, idempotencyKey: string, opts: { pollMs: number; timeoutMs: number }): Promise<{ url: string; jobId: string }> {
        const { references = [], ...rest } = body;
        // Higgsfield Soul models pick their own format and reject output_format (400 invalid_request).
        const format = body.model.startsWith('higgsfield-soul') ? {} : { output_format: 'png' };
        const handle = await this.submit(`sume/image/${body.model}`, { ...rest, ...format, ...(references.length ? { image_urls: references } : {}) }, idempotencyKey);
        const res = await this.wait(handle, opts);
        if (res.status !== 'completed') throw new SumeError(`Image job ${handle.request_id} ${res.status}${res.error ? `: ${res.error}` : ''}`, 0, false);
        // Never mistake an echoed input reference for the result.
        const fresh = (urls: string[]) => urls.filter((u) => !references.includes(u));
        const url = fresh((res.images ?? []).map((i) => i.url))[0] ?? fresh(imageUrls(await this.request<Record<string, unknown>>('GET', `/v1/jobs/${handle.request_id}/result`)))[0];
        if (!url) throw new SumeError(`Image job ${handle.request_id} finished without an image`, 0, false);
        return { url, jobId: handle.request_id };
    }

    uploadFile(path: string): Promise<string> {
        return Promise.reject(new Error(`Sume has no upload API; references must be public HTTPS URLs (skipping ${path})`));
    }
}
