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
    if (shot.usesPresenter) parts.push(`The presenter: ${list.presenter.description}.`);
    if (withDialogue && shot.voiceoverLine && shot.usesPresenter) {
        parts.push(`The presenter says to camera, ${list.presenter.voice}: "${shot.voiceoverLine.replace(/"/g, "'")}"`);
    } else if (withDialogue && shot.voiceoverLine) {
        parts.push(`Voiceover (${list.presenter.voice}): "${shot.voiceoverLine.replace(/"/g, "'")}"`);
    }
    parts.push('Vertical 9:16 short-form social video. No on-screen text, no captions, no watermarks, no logos other than the product.');
    return parts.join(' ');
}

const clampInt = (x: number, min: number, max: number) => Math.min(max, Math.max(min, Math.ceil(x)));

export function buildShotRequest(shot: PlannedShot, list: ShotList, refs: ShotRefs, config: Config, mode: 'draft' | 'final'): ShotRequest {
    const r = config.render;
    const resolution = mode === 'draft' ? r.draftResolution : r.finalResolution;
    const prompt = buildShotPrompt(shot, list, r.generateAudio && r.voiceover === 'model-audio');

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

/** Body for the one-off presenter still (new AI character, never derived from the source video). */
export function buildPresenterImageRequest(list: ShotList, config: Config): { modelPath: string; body: Record<string, unknown> } {
    return {
        modelPath: config.render.presenterImageModel,
        body: {
            prompt: `Vertical portrait photo for a UGC social video, phone camera look, natural light. ${list.presenter.description}. Looking at the camera, neutral friendly expression, plain home background.`,
            aspect_ratio: '9:16',
        },
    };
}
