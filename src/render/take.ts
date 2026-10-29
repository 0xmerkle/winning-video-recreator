/**
 * Single-take rendering: the whole video as one continuous generation (or as few as the model's length limit
 * allows), prompted as one timed script. One generation means one voice per person, one room sound and no seams;
 * shot-by-shot generation invents every voice again after each cut and reads as stitched together.
 */
import type { Config } from '../config.js';
import type { PlannedShot, ShotList } from '../recreate/schema.js';
import type { ShotRequest } from './models.js';
import { tagNames } from './models.js';

/** Longest clip each model generates in one request (seconds). */
const MAX_TAKE: Record<string, number> = { 'wan-3.0': 30, 'seedance-2.5': 30, 'kling-3.0-std': 15 };
const MIN_TAKE: Record<string, number> = { 'wan-3.0': 2, 'seedance-2.5': 4, 'kling-3.0-std': 3 };

export interface TakeShot {
    shot: PlannedShot;
    /** Start and end within the take, in seconds, after any time scaling. */
    start: number;
    end: number;
}

export interface TakeSegment {
    index: number;
    shots: TakeShot[];
    /** Whole seconds requested from the model. */
    duration: number;
}

export interface TakePlan {
    segments: TakeSegment[];
    /** How much shot durations were scaled to fit (1 = unchanged). */
    scale: number;
    /** Shot windows on the final timeline, for timed text overlays. */
    timeline: { shot: PlannedShot; start: number; end: number }[];
}

/**
 * Fits the shot list into as few takes as possible. A video up to 25% longer than the model's maximum is
 * tightened into one take (pacing stays within the writer's 20% rule) instead of adding a seam. Longer videos
 * are split at shot boundaries into balanced segments.
 */
export function planTake(list: ShotList, model: string): TakePlan {
    const max = MAX_TAKE[model] ?? 15;
    const min = MIN_TAKE[model] ?? 4;
    const total = list.shots.reduce((t, s) => t + s.durationSeconds, 0);
    const scale = total > max && total <= max * 1.25 ? max / total : 1;
    const scaled = list.shots.map((shot) => ({ shot, seconds: shot.durationSeconds * scale }));
    const count = Math.max(1, Math.ceil((total * scale) / max - 1e-9));
    const target = (total * scale) / count;

    const segments: TakeSegment[] = [];
    let current: { shot: PlannedShot; seconds: number }[] = [];
    let currentLen = 0;
    for (const item of scaled) {
        // Close a segment when adding the next shot would overshoot the target more than stopping short would.
        const wouldBe = currentLen + item.seconds;
        if (current.length && segments.length < count - 1 && (wouldBe > max || Math.abs(wouldBe - target) > Math.abs(currentLen - target))) {
            segments.push(toSegment(segments.length + 1, current, min, max));
            current = [];
            currentLen = 0;
        }
        current.push(item);
        currentLen += item.seconds;
    }
    if (current.length) segments.push(toSegment(segments.length + 1, current, min, max));

    const timeline: TakePlan['timeline'] = [];
    let offset = 0;
    for (const seg of segments) {
        for (const ts of seg.shots) timeline.push({ shot: ts.shot, start: offset + ts.start, end: offset + ts.end });
        offset += seg.duration;
    }
    return { segments, scale, timeline };
}

function toSegment(index: number, items: { shot: PlannedShot; seconds: number }[], min: number, max: number): TakeSegment {
    const length = items.reduce((t, i) => t + i.seconds, 0);
    const duration = Math.min(max, Math.max(min, Math.round(length)));
    // Stretch or squeeze the shot windows to the whole-second duration the model will actually produce.
    const k = duration / length;
    let t = 0;
    const shots = items.map((i) => {
        const start = t;
        t += i.seconds * k;
        return { shot: i.shot, start, end: t };
    });
    return { index, shots, duration };
}

const fmt = (s: number) => (Math.round(s * 10) / 10).toString();
const trimDot = (s: string) => s.trim().replace(/[.\s]+$/, '');
const BEAT = /(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s\b\s*:?/;

/** First sentence, cut at a word boundary: long bios dilute a long prompt and the reference photo carries the look. */
function brief(s: string, max: number): string {
    const first = trimDot(s.split(/(?<=[.;])\s/)[0] ?? s);
    if (first.length <= max) return first;
    // Cut at the last comma inside the limit so the phrase stays whole; fall back to a word boundary.
    const cut = first.slice(0, max);
    const comma = cut.lastIndexOf(',');
    return comma > max / 2 ? cut.slice(0, comma) : cut.replace(/[\s,;]+\S*$/, '');
}

/** A shot's action for the timeline: its timed beats only. Writers often open with a style preamble that the take prompt already states once. */
function actionOnly(visualPrompt: string): string {
    const at = visualPrompt.search(BEAT);
    const body = trimDot(at > 0 ? visualPrompt.slice(at) : visualPrompt);
    // ...and often close with a style tail ("Ultra-wide distortion, natural light, raw phone footage").
    const sentences = body.split(/(?<=\.)\s+/);
    while (sentences.length > 1 && /\b(footage|distortion|grading|ugc)\b/i.test(sentences.at(-1) ?? '') && !BEAT.test(sentences.at(-1) ?? '')) sentences.pop();
    return trimDot(sentences.join(' '));
}

/** Shifts a shot's relative beats ("0-1.5s:") onto the take's timeline and scales them to the shot's window. */
export function shiftBeats(text: string, start: number, k: number): string {
    return text.replace(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s\b/g, (_m, a: string, b: string) => `${fmt(start + Number(a) * k)}-${fmt(start + Number(b) * k)}s`);
}

/**
 * The take prompt. Order matters for video models: what kind of footage it is first, then who is in it, then
 * the timeline with every line of dialogue in order, then the sound and the style. Names are swapped for
 * visual tags because the model can only match what it sees.
 */
export function buildTakePrompt(seg: TakeSegment, list: ShotList, opts: { withDialogue: boolean; continuation: boolean; product?: { name: string; description: string } }): string {
    const cast = list.cast ?? [];
    const inTake = new Set(seg.shots.flatMap((s) => s.shot.inFrame ?? []));
    const people = cast.filter((c) => inTake.has(c.name));
    const continuous = seg.shots.slice(1).every((s) => !/\bcut\b/i.test(s.shot.transition));
    const first = seg.shots[0]?.shot;

    const lines: string[] = [];
    lines.push(
        continuous
            ? `One continuous, unedited ${seg.duration}-second vertical 9:16 phone video, a single take with no cuts.`
            : `A ${seg.duration}-second vertical 9:16 phone video with a few hard cuts where marked, posted as-is to TikTok.`,
    );
    if (first) lines.push(`${trimDot(tagNames(first.camera, list))}.`);
    if (opts.continuation) lines.push('It continues straight on from the first frame: same room, same people, same light.');
    if (people.length) {
        lines.push(`People (match the reference photos): ${people.map((c) => `the ${c.tag || c.name}, ${brief(c.demeanor, 110).toLowerCase()}`).join('; ')}.`);
    }
    // In one long take the product photo is one reference among several and gets lost unless the prompt places it.
    if (opts.product && seg.shots.some((s) => s.shot.usesProductImage)) {
        lines.push(`Product: a ${opts.product.name} can exactly like the product reference photo (${brief(opts.product.description.split(/(?<=\.)\s/).slice(-1)[0] ?? opts.product.description, 160).toLowerCase()}) stands on the table near the players, label toward the camera, and stays visible in most of the video; someone picks it up and drinks from it once.`);
    }
    lines.push('Timeline:');
    for (const ts of seg.shots) {
        const s = ts.shot;
        const k = (ts.end - ts.start) / Math.max(0.1, s.durationSeconds);
        const window = `${fmt(ts.start)}-${fmt(ts.end)}s`;
        const cut = ts !== seg.shots[0] && /\bcut\b/i.test(s.transition) ? 'Hard cut. ' : '';
        const raw = actionOnly(s.visualPrompt);
        const action = shiftBeats(tagNames(raw, list), ts.start, k);
        // Beats already carry their own times; only untimed actions get the shot's window.
        let line = BEAT.test(raw) ? `${cut}${action}.` : `${window}: ${cut}${action}.`;
        if (opts.withDialogue && s.voiceoverLine) {
            const speaker = cast.find((c) => c.name === s.speaker);
            const who = speaker?.tag ? `the ${speaker.tag}` : 'someone off camera';
            line += ` ${who.charAt(0).toUpperCase()}${who.slice(1)} says ${s.talksToCamera ? 'into the phone' : 'to the others'}: "${s.voiceoverLine.replace(/"/g, "'")}"`;
        }
        lines.push(line);
    }
    lines.push(
        opts.withDialogue
            ? `Sound: only what the phone mic hears in that room: friends talking at normal volume, short real laughs, the game clicking, room tone. Each person keeps one natural, ordinary voice for the whole video; ${brief(list.presenter.voice, 90).toLowerCase()}. Lines come quickly, with small overlaps. No music, no narrator, no announcer voice, no sound effects.`
            : 'Sound: room tone and the game clicking only. No music, no narrator.',
    );
    lines.push(
        'Look: raw handheld phone footage, auto exposure, a blown-out window, slight noise and motion blur on fast moves, no color grading, nothing cinematic. Ordinary people with relaxed, unposed expressions; nobody mugs for the camera. The camera never leaves this room. Keep every face, outfit and the product exactly as in the reference photos. No on-screen text, captions or watermarks.',
    );
    return lines.join('\n');
}

export const takeLimits = (model: string) => ({ max: MAX_TAKE[model] ?? 15, min: MIN_TAKE[model] ?? 4 });

/**
 * Request for one take segment on Sume. The first segment carries the references (set still, every person in
 * the take, the product photo); later segments start from the previous segment's last frame instead, because
 * Seedance refuses image_url together with references and the frame already holds the people.
 */
export function buildTakeRequest(
    seg: TakeSegment,
    list: ShotList,
    config: Config,
    refs: { setUrl: string | null; castImageUrls: Record<string, string>; productImageUrls: string[]; openingFrameUrl?: string | null },
    startFrameUrl: string | null,
): ShotRequest {
    const r = config.render;
    if (r.provider !== 'sume') throw new Error('Single-take rendering is implemented for render.provider sume; use render.strategy "shots" on Higgsfield.');
    const withDialogue = r.generateAudio && r.voiceover === 'model-audio';
    const prompt = buildTakePrompt(seg, list, { withDialogue, continuation: Boolean(startFrameUrl), product: { name: config.product.name, description: config.product.description } });
    const body: Record<string, unknown> = { model: r.model, prompt, duration: seg.duration, resolution: r.resolution, aspect_ratio: r.aspectRatio, generate_audio: r.generateAudio };
    if (startFrameUrl) {
        body.image_url = startFrameUrl;
    } else if (refs.openingFrameUrl) {
        // A composed opening frame holds the room, the first people and the real product in place. Objects in the
        // first frame persist through a take; a product that is only a reference gets dropped. Sume refuses
        // image_url together with reference images for both Wan and Seedance (400 invalid_request, 2026-10-28),
        // so people who enter later come from the prompt's visual tags.
        body.image_url = refs.openingFrameUrl;
    } else {
        const people = [...new Set(seg.shots.flatMap((s) => s.shot.inFrame ?? []))].map((n) => refs.castImageUrls[n]).filter((u): u is string => Boolean(u));
        const usesProduct = seg.shots.some((s) => s.shot.usesProductImage);
        const images = [...(refs.setUrl ? [refs.setUrl] : []), ...people, ...(usesProduct ? refs.productImageUrls.slice(0, 1) : [])].slice(0, 10);
        if (images.length) body.reference_image_urls = images;
    }
    return { modelPath: `sume/${r.model}`, body, generatedSeconds: seg.duration, resolution: r.resolution, usesReferences: Boolean(body.reference_image_urls) };
}

/**
 * Opening frame for a single take: the first shot's composition with the real product placed where nobody can
 * miss it. Inputs, in order: the set still, the people in the first shot, the product photo.
 */
export function buildOpeningFramePrompt(list: ShotList, people: string[], hasSet: boolean, hasProduct: boolean): string {
    const first = list.shots[0];
    const lines: string[] = ['A single frame grabbed from a vertical 9:16 phone video, not a posed photo.'];
    if (first) lines.push(`${trimDot(first.firstFrame || actionOnly(first.visualPrompt))}.`);
    if (people.length > 1) lines.push('Widen the framing just enough that every person below is visible in this frame, even if some are partly cut off at the edges.');
    let n = 1;
    if (hasSet) lines.push(`Image ${n++} is the room: keep its layout, light and clutter.`);
    for (const name of people) {
        const c = (list.cast ?? []).find((x) => x.name === name);
        lines.push(`Image ${n++} is ${c?.tag ? `the ${c.tag}` : name}: keep the same face, hair and clothes.`);
    }
    if (hasProduct) {
        lines.push(`Image ${n++} is the product. Put one of these cans on the table in the foreground, close to the camera and clearly in focus, label facing the camera so the logo and illustration are readable. Reproduce it exactly; ignore the hands, text and background of that photo.`);
    }
    lines.push('Ordinary people mid-moment with relaxed expressions, not looking at the lens. Phone-camera quality: slight noise, auto exposure, natural skin, no retouching. No text or captions.');
    return lines.join(' ');
}
