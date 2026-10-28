/**
 * Slide backgrounds. Pinterest pins are mood references only: Claude picks a few from thumbnails and describes
 * what makes them feel real, and Sume's image model makes a NEW photo in that look. Models that take reference
 * images get the pins too; text-only models (Soul, Seedream 5) get only Claude's description. A pin is never used as a background itself (copyright, and platforms
 * push down reposted images), and generated outputs are checked not to be Pinterest URLs.
 */
import { createHash } from 'node:crypto';

import { z } from 'zod';

import { claudeStructured, type ContentPart } from '../lib/claude.js';
import type { RunContext } from '../run.js';
import type { ScrapeCreatorsClient } from '../sources/scrapecreators.js';
import type { Slide, SlidePlan } from './schema.js';

export interface Pin {
    id: string;
    query: string;
    alt: string;
    /** Small image shown to Claude when picking. */
    thumb: string;
    /** Larger image passed to the image model as a reference. */
    ref: string;
}

const PIN_HOSTS = /(^|\.)(pinimg\.com|pinterest\.[a-z.]+)$/i;

/** Sume Image Router models that refuse image_urls (from GET /v1/image-router/models, 2026-10-25). */
const TEXT_ONLY_MODELS = new Set(['higgsfield-soul', 'higgsfield-soul-standard', 'higgsfield-soul-cinema', 'seedream-5-pro', 'seedream-5-lite', 'z-image']);
export const takesReferences = (model: string) => !TEXT_ONLY_MODELS.has(model);

export interface Picked {
    pins: Pin[];
    /** What to borrow from the pins, in words: framing, light, setting details, the kind of camera. */
    borrow: string;
}

type Json = Record<string, unknown>;

/** Usable pins from a Scrape Creators /v1/pinterest/search reply: real image pins, portrait-ish, not ads. */
export function pinsFromSearch(data: Json, query: string, limit: number): Pin[] {
    const pins = (data.pins as Json[] | undefined) ?? [];
    const out: Pin[] = [];
    for (const p of pins) {
        const images = p.images as Record<string, { url?: string; width?: number; height?: number }> | undefined;
        const thumb = images?.['236x'];
        const ref = images?.['736x'] ?? images?.orig;
        if (!thumb?.url || !ref?.url || p.is_promoted) continue;
        if (thumb.width && thumb.height && thumb.height / thumb.width < 1.1) continue;
        out.push({ id: `p${out.length + 1}-${String(p.id).slice(-6)}`, query, alt: String(p.auto_alt_text ?? p.seo_alt_text ?? p.title ?? '').slice(0, 160), thumb: thumb.url, ref: ref.url });
        if (out.length >= limit) break;
    }
    return out;
}

export async function searchPins(sc: ScrapeCreatorsClient, query: string, limit: number): Promise<Pin[]> {
    return pinsFromSearch(await sc.get('/v1/pinterest/search', { query }), query, limit);
}

const PickSchema = z.object({
    slides: z.array(
        z.object({
            index: z.number().int(),
            pins: z.array(z.string()).describe('1 or 2 pin ids'),
            borrow: z.string().describe('What to copy from those pins, concretely: framing and camera height, light source and colour, the kind of place and its clutter, how the people appear, the phone-photo qualities that make it feel real. Never describe a specific person.'),
        }),
    ),
});

/** One vision call for the whole set: which pins each pinterest-ref slide should take its mood from. */
export async function pickReferences(ctx: RunContext, plan: SlidePlan, pins: Pin[]): Promise<Map<number, Picked>> {
    const wanted = plan.slides.filter((s) => s.background.source === 'pinterest-ref');
    const picks = new Map<number, Picked>();
    if (!wanted.length || !pins.length) return picks;
    const content: ContentPart[] = [
        {
            type: 'text',
            text: `We're making a TikTok photo slideshow. Shared look: ${plan.look}\n\nSlides that need a mood reference:\n${wanted.map((s) => `- slide ${s.index} (${s.purpose}): ${s.background.prompt} [searched "${s.background.pinterestQuery}"]`).join('\n')}\n\nPick 1 or 2 pins per slide that look most like REAL photos people took on their phones (not stock, not editorial, not AI) and fit that slide and the shared look, so the set feels like one post. Prefer photos without any text, logos or watermarks and without a recognizable person. Then say concretely what to borrow from them. We will NOT use the pins themselves; a model makes new photos inspired by them.`,
        },
    ];
    for (const p of pins) {
        const res = await fetch(p.thumb, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
        if (!res?.ok) continue;
        content.push({ type: 'text', text: `pin ${p.id} (from "${p.query}"): ${p.alt}` }, { type: 'image', mediaType: 'image/jpeg', base64: Buffer.from(await res.arrayBuffer()).toString('base64') });
    }
    const { data } = await claudeStructured(ctx, { system: 'You are a photo editor choosing mood references for a cohesive social slideshow.', content, schema: PickSchema, label: 'slides pick references', maxTokens: 4000 });
    const byId = new Map(pins.map((p) => [p.id, p]));
    for (const s of data.slides) {
        const chosen = s.pins.map((id) => byId.get(id)).filter((p): p is Pin => Boolean(p)).slice(0, 2);
        if (chosen.length) picks.set(s.index, { pins: chosen, borrow: s.borrow.trim() });
    }
    return picks;
}

/** What makes a generated photo pass as one a real person took and posted. */
export const REAL_PHOTO =
    'A candid, unedited photo taken on an iPhone main camera with default settings: deep focus with the background in focus too, iPhone HDR, slightly uneven exposure, a little sensor noise, true-to-life colour (not a cold blue-grey grade, not a warm golden one), no filter. Ordinary and lived-in: real wear and clutter, real skin texture, nothing staged. Not cinematic, not editorial, not a stock photo, not a 3D render: no bokeh, no lens flare, no golden glow, no dramatic light, no perfect symmetry.';

export function backgroundPrompt(plan: SlidePlan, slide: Slide, picked: { withImages: boolean; borrow?: string }): string {
    return [
        picked.withImages
            ? 'A new, original photograph. Use the reference images only for mood, light and composition: different people, a different place and different objects.'
            : 'A new, original photograph.',
        slide.background.prompt.trim(),
        ...(picked.borrow ? [`Feel to borrow: ${picked.borrow}`] : []),
        `Shared look for the whole set: ${plan.look.trim()}`,
        REAL_PHOTO,
        `Keep a plainer area in the ${slide.background.textSpace} third of the frame where text will go.`,
        'Vertical 9:16. No text, letters, numbers, logos, watermarks, signs or app screens anywhere in the image.',
    ].join(' ');
}

/** A character-mode slide: the approved mascot (passed as the reference image) doing what the slide needs. */
export function characterPrompt(slide: Slide, mascot: { description: string; style: string; background: string }): string {
    // On an app slide the compositor moves the mascot left and lays an iPhone over the right; the model only has to
    // draw it centred, facing right (it ignores "stay in the left half").
    const presenting = slide.background.source === 'character-app';
    return [
        `The exact same character as in the reference image: ${mascot.description}. Keep its design, colours, proportions and accessories identical; only its pose and expression change.`,
        // The iPhone is laid over afterwards; naming it makes the model draw a second one.
        presenting ? slide.background.prompt.trim().replace(/\b(?:an?|the|its|our)\s+(?:iPhone|phone|screen|app)(?:\s+screen)?\b/gi, 'something beside it') : slide.background.prompt.trim(),
        ...(presenting ? ['Full body, small and centred in the frame, with lots of empty background on every side, turned slightly to its left (our right) and pointing toward that side. It holds nothing, and there is no phone, screen, tablet or other device anywhere in the image.'] : []),
        `Style: ${mascot.style}. Background: ${mascot.background}; nothing else in the scene beyond the props named.`,
        `Keep the ${slide.background.textSpace} third of the frame empty for text.`,
        'Vertical 9:16. No text, letters, numbers, logos or watermarks anywhere in the image.',
    ].join(' ');
}

/** The mascot reference must be a live public link (Sume takes references only by URL). */
export async function assertReferenceLive(url: string): Promise<void> {
    const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!res || (res.status !== 200 && res.status !== 206)) {
        throw new Error(`The mascot reference link no longer works (${res ? res.status : 'unreachable'}): ${url}. Host the approved mascot image (slides.mascot.referencePath) at a public HTTPS link and update slides.mascot.referenceUrl.`);
    }
}

export const requestHash = (body: unknown) => createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);

/** Refuses an output that is really a Pinterest image (a reference must never become the background). */
export function assertGenerated(url: string): void {
    if (PIN_HOSTS.test(new URL(url).host)) throw new Error(`Refusing a Pinterest image as a slide background: ${url}`);
}
