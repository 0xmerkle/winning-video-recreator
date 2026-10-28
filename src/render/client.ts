/**
 * One interface over the video providers, so the render stage doesn't care who runs the model.
 * Each generate call submits, waits and returns the output URL (or why there is none).
 */
import type { Config } from '../config.js';
import { HiggsfieldClient } from './higgsfield.js';
import type { ShotRequest } from './models.js';
import { SumeClient } from './sume.js';

export type Provider = Config['render']['provider'];

export interface GenerateResult {
    status: string;
    url?: string;
    error?: string;
    requestId: string;
}

export interface GenerateOptions {
    pollMs: number;
    timeoutMs: number;
    onSubmitted?: (requestId: string) => void;
    onStatus?: (status: string) => void;
}

export interface RenderClient {
    readonly provider: Provider;
    uploadFile(path: string): Promise<string>;
    /** Provider's own price for the request, or null when it has none (then the config table is used). */
    estimateUsd(req: ShotRequest): Promise<number | null>;
    generateVideo(req: ShotRequest, idempotencyKey: string, opts: GenerateOptions): Promise<GenerateResult>;
    /** Text to image, or an edit/composite when imageUrls are given (models that take input images). */
    generateImage(model: string, prompt: string, idempotencyKey: string, opts: GenerateOptions, imageUrls?: string[]): Promise<GenerateResult>;
}

class HiggsfieldRenderClient implements RenderClient {
    readonly provider = 'higgsfield' as const;
    private readonly hf = new HiggsfieldClient();

    uploadFile(path: string) {
        return this.hf.uploadFile(path);
    }

    async estimateUsd(req: ShotRequest) {
        return (await this.hf.estimate(req.modelPath, req.body))?.usd ?? null;
    }

    private async run(modelPath: string, body: Record<string, unknown>, idempotencyKey: string, opts: GenerateOptions): Promise<GenerateResult> {
        const handle = await this.hf.submit(modelPath, body, idempotencyKey);
        opts.onSubmitted?.(handle.request_id);
        const res = await this.hf.wait(handle, { pollMs: opts.pollMs, timeoutMs: opts.timeoutMs, onStatus: opts.onStatus });
        const url = res.video?.url ?? res.images?.[0]?.url;
        return { status: res.status, url: res.status === 'completed' ? url : undefined, error: res.error, requestId: handle.request_id };
    }

    generateVideo(req: ShotRequest, idempotencyKey: string, opts: GenerateOptions) {
        return this.run(req.modelPath, req.body, idempotencyKey, opts);
    }

    generateImage(model: string, prompt: string, idempotencyKey: string, opts: GenerateOptions, imageUrls?: string[]) {
        return this.run(model, { prompt, aspect_ratio: '9:16', ...(imageUrls?.length ? { image_urls: imageUrls } : {}) }, idempotencyKey, opts);
    }
}

class SumeRenderClient implements RenderClient {
    readonly provider = 'sume' as const;
    private readonly sume = new SumeClient();

    uploadFile(path: string) {
        return this.sume.uploadFile(path);
    }

    async estimateUsd() {
        // Sume has no estimate endpoint; prices are the provider's list price, kept in budget.usdPerSecond.
        return null;
    }

    private async finish(handle: { jobId: string; statusUrl: string; resultUrl: string }, opts: GenerateOptions): Promise<GenerateResult> {
        opts.onSubmitted?.(handle.jobId);
        const res = await this.sume.wait(handle, { pollMs: opts.pollMs, timeoutMs: opts.timeoutMs, onStatus: opts.onStatus });
        return { status: res.status, url: res.url, error: res.error, requestId: res.jobId };
    }

    async generateVideo(req: ShotRequest, idempotencyKey: string, opts: GenerateOptions) {
        return this.finish(await this.sume.submitVideo(req.body, idempotencyKey), opts);
    }

    async generateImage(model: string, prompt: string, idempotencyKey: string, opts: GenerateOptions, imageUrls?: string[]) {
        return this.finish(await this.sume.submitImage({ model, prompt, aspect_ratio: '9:16', ...(imageUrls?.length ? { image_urls: imageUrls } : {}) }, idempotencyKey), opts);
    }
}

export function createRenderClient(config: Config): RenderClient {
    return config.render.provider === 'sume' ? new SumeRenderClient() : new HiggsfieldRenderClient();
}
