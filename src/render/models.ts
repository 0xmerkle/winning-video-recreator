/**
 * Model adapters: turn one planned shot into a Higgsfield request. Schemas from
 * https://docs.higgsfield.ai/docs/models/seedance-2-5/{text-to-video,reference-to-video}.md and
 * https://docs.higgsfield.ai/docs/models/kling-3/standard-text-to-video.md (checked 2026-10-08), and
 * https://docs.higgsfield.ai/docs/models/wan-3/{text-to-video,reference-to-video}.md (checked 2026-10-21).
 */
import type { Config } from '../config.js';
import type { PlannedShot, ShotList } from '../recreate/schema.js';

export interface ShotRequest {
    modelPath: string;
    body: Record<string, unknown>;
    /** Seconds the model will generate (and bill). Usually >= the shot's on-screen duration; stitch trims. */
    generatedSeconds: number;
    resolution: string;
    usesReferences: boolean;
}

export interface ShotRefs {
    presenterImageUrl: string | null;
    productImageUrls: string[];
}

export function buildShotPrompt(shot: PlannedShot, list: ShotList, withDialogue: boolean): string {
    const parts = [shot.visualPrompt.trim()];
    // A shot's own delivery wins over the presenter's default voice, so a calm beat after a loud one stays calm.
    // (Shot lists written before `delivery` existed have none and keep the old prompt exactly.)
    const delivery = shot.delivery?.trim();
    const voice = delivery || list.presenter.voice;
    if (shot.usesPresenter) parts.push(`The presenter: ${list.presenter.description}.`);
    if (shot.usesPresenter && delivery) parts.push(`In this shot the presenter is ${delivery}.`);
    if (withDialogue && shot.voiceoverLine && shot.usesPresenter) {
        parts.push(`The presenter says to camera, ${voice}: "${shot.voiceoverLine.replace(/"/g, "'")}"`);
    } else if (withDialogue && shot.voiceoverLine) {
        parts.push(`Voiceover (${voice}): "${shot.voiceoverLine.replace(/"/g, "'")}"`);
    }
    parts.push('Vertical 9:16 short-form social video. No on-screen text, no captions, no watermarks, no logos other than the product.');
    return parts.join(' ');
}

const clampInt = (x: number, min: number, max: number) => Math.min(max, Math.max(min, Math.ceil(x)));

export function buildShotRequest(shot: PlannedShot, list: ShotList, refs: ShotRefs, config: Config, mode: 'draft' | 'final'): ShotRequest {
    const r = config.render;
    const resolution = mode === 'draft' ? r.draftResolution : r.finalResolution;
    const prompt = buildShotPrompt(shot, list, r.generateAudio && r.voiceover === 'model-audio');

    if (r.provider === 'sume') return buildSumeShotRequest(shot, refs, config, prompt, resolution);

    if (r.model === 'wan-3.0') {
        // 2-30s, so short cuts aren't padded to 4s like Seedance. Reference mode takes up to 10 images.
        const duration = clampInt(shot.durationSeconds, 2, 30);
        const images = [
            ...(shot.usesPresenter && refs.presenterImageUrl ? [refs.presenterImageUrl] : []),
            ...(shot.usesProductImage ? refs.productImageUrls : []),
        ].slice(0, 10);
        const common = { prompt, duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
        if (images.length) {
            return { modelPath: 'alibaba/wan-3.0/reference-to-video', body: { ...common, image_urls: images }, generatedSeconds: duration, resolution, usesReferences: true };
        }
        return { modelPath: 'alibaba/wan-3.0/text-to-video', body: common, generatedSeconds: duration, resolution, usesReferences: false };
    }

    if (r.model === 'seedance-2.5') {
        const duration = clampInt(shot.durationSeconds, 4, 30);
        const images = [
            ...(shot.usesPresenter && refs.presenterImageUrl ? [refs.presenterImageUrl] : []),
            ...(shot.usesProductImage ? refs.productImageUrls : []),
        ].slice(0, 30);
        const common = { prompt, duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
        if (images.length) {
            return { modelPath: 'bytedance/seedance-2.5/reference-to-video', body: { ...common, image_urls: images }, generatedSeconds: duration, resolution, usesReferences: true };
        }
        return { modelPath: 'bytedance/seedance-2.5/text-to-video', body: common, generatedSeconds: duration, resolution, usesReferences: false };
    }

    // kling-3.0-std: text-to-video only in v0 (references ignored). 3-15s, 9:16, native sound.
    const duration = clampInt(shot.durationSeconds, 3, 15);
    return {
        modelPath: 'kling-video/v3.0/std/text-to-video',
        body: { prompt: prompt.slice(0, 2500), duration, aspect_ratio: r.aspectRatio, sound: r.generateAudio ? 'on' : 'off' },
        generatedSeconds: duration,
        resolution: '720p',
        usesReferences: false,
    };
}

/**
 * Sume Video Router (https://docs.sume.com/models/video-router.md): one flat body with the catalog model id.
 * References go in reference_image_urls and must be public HTTPS URLs (Sume has no uploads), so only the
 * generated presenter still and http(s) product images can be used. Duration limits are per model.
 */
const SUME_DURATIONS: Record<string, [number, number]> = { 'wan-3.0': [2, 30], 'seedance-2.5': [4, 30], 'seedance-2-mini': [4, 15] };

function buildSumeShotRequest(shot: PlannedShot, refs: ShotRefs, config: Config, prompt: string, resolution: string): ShotRequest {
    const r = config.render;
    const [min, max] = SUME_DURATIONS[r.model] ?? [4, 15];
    const duration = clampInt(shot.durationSeconds, min, max);
    const images = [
        ...(shot.usesPresenter && refs.presenterImageUrl ? [refs.presenterImageUrl] : []),
        ...(shot.usesProductImage ? refs.productImageUrls.filter((u) => /^https:\/\//i.test(u)) : []),
    ].slice(0, 10);
    const body: Record<string, unknown> = { model: r.model, prompt, duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
    if (images.length) body.reference_image_urls = images;
    return { modelPath: `sume/video/${r.model}`, body, generatedSeconds: duration, resolution, usesReferences: images.length > 0 };
}

/** Body for the one-off presenter still (new AI character, never derived from the source video). */
export function buildPresenterImageRequest(list: ShotList, config: Config): { modelPath: string; body: Record<string, unknown> } {
    const prompt = `Vertical portrait photo for a UGC social video, phone camera look, natural light. ${list.presenter.description}. Looking at the camera, neutral friendly expression, plain home background.`;
    if (config.render.provider === 'sume') {
        return { modelPath: `sume/image/${config.render.sumeImageModel}`, body: { model: config.render.sumeImageModel, prompt, aspect_ratio: '9:16' } };
    }
    return { modelPath: config.render.presenterImageModel, body: { prompt, aspect_ratio: '9:16' } };
}
