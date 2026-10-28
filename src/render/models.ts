/**
 * Model adapters: turn one planned shot into a render request for the configured provider.
 * Higgsfield schemas: https://docs.higgsfield.ai/docs/models/seedance-2-5/{text-to-video,reference-to-video}.md,
 * https://docs.higgsfield.ai/docs/models/kling-3/standard-text-to-video.md (checked 2026-10-08) and
 * https://docs.higgsfield.ai/docs/models/wan-3/{text-to-video,reference-to-video}.md (checked 2026-10-21).
 * Sume: https://www.sume.com/docs/video, one endpoint for every video model (checked 2026-10-28).
 */
import type { Config } from '../config.js';
import type { PlannedShot, ShotList } from '../recreate/schema.js';

export interface ShotRequest {
    /** Higgsfield: the model path to POST to. Sume: "sume/<model id>" (the model id is in the body). */
    modelPath: string;
    body: Record<string, unknown>;
    /** Seconds the model will generate (and bill). Usually >= the shot's on-screen duration; stitch trims. */
    generatedSeconds: number;
    resolution: string;
    usesReferences: boolean;
}

export interface ShotRefs {
    /** Single presenter still, for shot lists written before `cast` existed. */
    presenterImageUrl: string | null;
    /** One neutral reference still per cast member, keyed by name. */
    castImageUrls: Record<string, string>;
    productImageUrls: string[];
    /** Storyboard keyframe per shot index: when present the shot is animated from it (image-to-video). */
    keyframeUrls?: Record<number, string>;
    /** End keyframe per shot index, for shots whose camera moves somewhere else: pins where the move lands. */
    endKeyframeUrls?: Record<number, string>;
}

/**
 * Appended to every shot. Video models default to a cinematic, posed, over-acted look; this pushes them back
 * toward an unedited phone clip. Kept short so it doesn't drown the shot itself.
 */
export const REALISM_SUFFIX =
    'Raw, unedited vertical 9:16 phone video as posted on TikTok: no color grading, no cinematic camera moves, natural skin texture. People are relaxed and unposed, with ordinary expressions and mouths closed between lines. Nobody mugs for the camera. No on-screen text, captions, watermarks or logos other than the product.';

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
/** One sentence, ending in exactly one period (writers often end fields with their own). */
const sentence = (s: string) => `${s.trim().replace(/[.\s]+$/, '')}.`;

/** Shorter realism line for image-to-video: the keyframe already carries the look, the prompt only steers motion. */
export const MOTION_REALISM =
    'Raw handheld phone video, no color grading, no cinematic moves. The camera stays inside the room shown in the first frame and never moves into another space. Keep every person, object and the product exactly as in the first frame. Ordinary, unposed expressions; nobody mugs for the camera. No on-screen text.';

/** Swap cast names for their visual tags: a video model can match "woman in gray sweatshirt", not "Maya". */
export function tagNames(text: string, list: ShotList): string {
    let out = text;
    for (const c of list.cast ?? []) {
        if (!c.tag) continue;
        out = out.replace(new RegExp(`\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}('s)?\\b`, 'g'), (_m, s: string | undefined) => `the ${c.tag}${s ?? ''}`);
    }
    return out;
}

function dialogueLine(shot: PlannedShot, list: ShotList, speakerName: (n: string) => string): string {
    const speaker = shot.speaker ? speakerName(shot.speaker) : 'A voice off camera';
    const to = shot.talksToCamera ? 'into the phone' : 'to the others, not to the camera';
    return `${speaker} says ${to}, in a normal conversational voice: ${quote(shot.voiceoverLine)}`;
}

/**
 * Keyframe (first frame) of a storyboarded shot, composed by an image model from the input photos in this order:
 * the empty set, then each person in frame, then the product photo. The prompt says which image is which.
 */
export function buildKeyframePrompt(shot: PlannedShot, list: ShotList, inputs: { set: boolean; people: string[]; product: boolean }, which: 'first' | 'last' = 'first'): string {
    const lines: string[] = [];
    let n = 1;
    if (inputs.set) lines.push(`Image ${n++} is the room: keep its layout, light and clutter.`);
    for (const name of inputs.people) {
        const c = (list.cast ?? []).find((x) => x.name === name);
        lines.push(`Image ${n++} is ${name}${c ? ` (${c.tag || c.look})` : ''}: keep the same face, hair and clothes.`);
    }
    if (inputs.product) lines.push(`Image ${n++} is the product: reproduce the can exactly, same colors, illustration and logo; ignore anything else in that photo (hands, text, background).`);
    return [
        'A single frame grabbed from a vertical 9:16 phone video, not a posed photo.',
        // firstFrame already says where the phone is; the camera move belongs to the motion prompt, not a still.
        sentence(which === 'last' ? shot.lastFrame ?? '' : shot.firstFrame || shot.visualPrompt),
        // With the set still attached, image 1 is the room; repeating its description only dilutes the composition.
        list.set && !inputs.set ? sentence(`Location: ${list.set}`) : '',
        ...lines,
        'Ordinary people mid-moment with relaxed, natural expressions, mouths mostly closed, not looking at the lens unless stated. Phone-camera image quality: slight noise, auto exposure, a blown-out window if there is one, natural skin texture, no retouching. No text, captions or watermarks.',
    ]
        .filter(Boolean)
        .join(' ');
}

/** Motion prompt for animating a keyframe: the camera, the timed beats, the line, and a short realism line. */
export function buildMotionPrompt(shot: PlannedShot, list: ShotList, withDialogue: boolean): string {
    const tag = (name: string) => {
        const c = (list.cast ?? []).find((x) => x.name === name);
        return c?.tag ? `The ${c.tag}` : name;
    };
    return [
        sentence(`Camera: ${tagNames(shot.camera, list)}`),
        sentence(tagNames(shot.visualPrompt, list)),
        withDialogue && shot.voiceoverLine ? dialogueLine(shot, list, tag) : '',
        MOTION_REALISM,
    ]
        .filter(Boolean)
        .join(' ');
}

export function buildShotPrompt(shot: PlannedShot, list: ShotList, withDialogue: boolean): string {
    const parts = [shot.visualPrompt.trim()];
    const cast = list.cast ?? [];
    if (cast.length) {
        if (list.set) parts.push(sentence(`Location: ${list.set}`));
        const inFrame = cast.filter((c) => (shot.inFrame ?? []).includes(c.name));
        if (inFrame.length) parts.push(sentence(`In frame: ${inFrame.map((c) => `${c.name}, ${c.look.replace(/[.\s]+$/, '')}; ${c.demeanor.replace(/[.\s]+$/, '')}`).join('. ')}`));
        if (withDialogue && shot.voiceoverLine) parts.push(dialogueLine(shot, list, (n) => n));
    } else {
        // Shot lists from before `cast`: one presenter description.
        if (shot.usesPresenter) parts.push(`The presenter: ${list.presenter.description}.`);
        if (withDialogue && shot.voiceoverLine && shot.usesPresenter) {
            parts.push(`The presenter says ${shot.talksToCamera === false ? 'to the others' : 'to camera'}, ${list.presenter.voice}: ${quote(shot.voiceoverLine)}`);
        } else if (withDialogue && shot.voiceoverLine) {
            parts.push(`Voiceover (${list.presenter.voice}): ${quote(shot.voiceoverLine)}`);
        }
    }
    parts.push(REALISM_SUFFIX);
    return parts.join(' ');
}

/** People references for a shot: the cast members in frame, or the single presenter still for older shot lists. */
function personRefs(shot: PlannedShot, refs: ShotRefs): string[] {
    const named = (shot.inFrame ?? []).map((n) => refs.castImageUrls[n]).filter((u): u is string => Boolean(u));
    if (named.length) return named;
    return shot.usesPresenter && refs.presenterImageUrl ? [refs.presenterImageUrl] : [];
}

const clampInt = (x: number, min: number, max: number) => Math.min(max, Math.max(min, Math.ceil(x)));

/** Duration range per model (seconds). */
const DURATIONS: Record<string, [number, number]> = { 'wan-3.0': [2, 30], 'seedance-2.5': [4, 30], 'kling-3.0-std': [3, 15] };

export function buildShotRequest(shot: PlannedShot, list: ShotList, refs: ShotRefs, config: Config): ShotRequest {
    const r = config.render;
    const resolution = r.resolution;
    const withDialogue = r.generateAudio && r.voiceover === 'model-audio';
    const [minS, maxS] = DURATIONS[r.model] ?? [4, 15];
    const duration = clampInt(shot.durationSeconds, minS, maxS);

    const keyframe = refs.keyframeUrls?.[shot.index];
    if (keyframe && r.provider === 'sume') {
        // Storyboarded: animate the composed first frame. Seedance refuses image_url together with references,
        // and the keyframe already holds the people and the product.
        const end = refs.endKeyframeUrls?.[shot.index];
        const body = { model: r.model, prompt: buildMotionPrompt(shot, list, withDialogue), duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio, image_url: keyframe, ...(end ? { end_image_url: end } : {}) };
        return { modelPath: `sume/${r.model}`, body, generatedSeconds: duration, resolution, usesReferences: false };
    }

    const prompt = buildShotPrompt(shot, list, withDialogue);
    // Both providers take up to 10 reference images for Wan; Sume caps every model at 10.
    const images = [...personRefs(shot, refs), ...(shot.usesProductImage ? refs.productImageUrls : [])].slice(0, 10);

    if (r.provider === 'sume') {
        if (r.model === 'kling-3.0-std') throw new Error('render.model kling-3.0-std is Higgsfield-only; use wan-3.0 or seedance-2.5 with provider sume.');
        const body: Record<string, unknown> = { model: r.model, prompt, duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
        if (images.length) body.reference_image_urls = images;
        return { modelPath: `sume/${r.model}`, body, generatedSeconds: duration, resolution, usesReferences: images.length > 0 };
    }

    if (r.model === 'wan-3.0' || r.model === 'seedance-2.5') {
        const base = r.model === 'wan-3.0' ? 'alibaba/wan-3.0' : 'bytedance/seedance-2.5';
        const common = { prompt, duration, resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
        if (images.length) {
            return { modelPath: `${base}/reference-to-video`, body: { ...common, image_urls: images }, generatedSeconds: duration, resolution, usesReferences: true };
        }
        return { modelPath: `${base}/text-to-video`, body: common, generatedSeconds: duration, resolution, usesReferences: false };
    }

    // kling-3.0-std on Higgsfield: text-to-video only (references ignored). 3-15s, 9:16, native sound.
    return {
        modelPath: 'kling-video/v3.0/std/text-to-video',
        body: { prompt: prompt.slice(0, 2500), duration, aspect_ratio: r.aspectRatio, sound: r.generateAudio ? 'on' : 'off' },
        generatedSeconds: duration,
        resolution: '720p',
        usesReferences: false,
    };
}

/** Prompt for the still of the empty set that anchors every keyframe. */
export function setPlatePrompt(set: string): string {
    // No drinks at all: cans in the set still get copied into every keyframe as plain, unlabeled cans. The real
    // product is added per shot from its photo.
    return `Candid smartphone photo of an empty room, nobody in it: ${set} Leave out every drink can, bottle, cup with a logo and product box, even where the description mentions them; the table has the rest of the clutter. Vertical 9:16, phone-camera quality, natural window light, a little noise, no retouching.`;
}

/** Image model for reference stills: the configured one, else the provider's default. */
export const imageModelFor = (config: Config) => config.render.presenterImageModel ?? (config.render.provider === 'sume' ? 'seedream-5-lite' : 'higgsfield-ai/soul/standard');

/**
 * Reference still for one cast member. Deliberately a plain, candid photo of one person with a neutral face:
 * the video model copies a reference's pose and expression, so a posed group shot grinning at the lens
 * (what the old presenter still was) turns every shot into a lineup of people mugging for the camera.
 */
export function castImagePrompt(member: { look: string; tag?: string }): string {
    // No set and no products: the still is only for the person. The set's description names the product, and an
    // invented can or box in the still gets copied into every shot instead of the real packshot reference.
    // The tag says woman/man; a look written without it lets the image model pick, and the video follows the still.
    return `Candid smartphone photo of one ordinary person${member.tag ? `, a ${member.tag.replace(/^(a|an|the)\s+/i, '')}` : ''}: ${member.look}. Plain, slightly messy home background with no drinks, cans, packaging, logos or branded products anywhere. Relaxed neutral expression, mouth closed, looking slightly away from the camera, mid-moment rather than posing. Natural window light, natural skin texture with pores and small imperfections, no retouching, no studio lighting. Vertical photo, upper body in frame.`;
}

/** Single presenter still, for shot lists without a cast. Same candid treatment. */
export function presenterImagePrompt(list: ShotList): string {
    return castImagePrompt({ look: list.presenter.description });
}
