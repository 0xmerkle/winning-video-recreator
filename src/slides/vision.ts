/**
 * The two Claude vision steps for slides:
 *  - place: look at each generated photo and move its text into calm, empty space (never over a face or the
 *    subject), keeping the words, line limits and safe area. Exact numbers, so the result is repeatable.
 *  - review: QA of the finished slides (readable, typos, text over the subject, AI artifacts, plan fidelity,
 *    whether the set flows), combined with the deterministic layout checks.
 */
import { readFile, rm } from 'node:fs/promises';

import { z } from 'zod';

import { claudeStructured, type ContentPart } from '../lib/claude.js';
import { ffmpeg } from '../lib/ffmpeg.js';
import type { Verdict } from '../qa/checks.js';
import type { RunContext } from '../run.js';
import { clampBlock, type SlidePlan, type TextBlock } from './schema.js';

export async function jpegPart(png: string, width: number): Promise<ContentPart> {
    const out = `${png}.${width}.jpg`;
    await ffmpeg(['-i', png, '-vf', `scale=${width}:-2`, '-q:v', '4', out]);
    const base64 = (await readFile(out)).toString('base64');
    await rm(out, { force: true });
    return { type: 'image', mediaType: 'image/jpeg', base64 };
}

const PlaceSchema = z.object({
    slides: z.array(
        z.object({
            index: z.number().int(),
            blocks: z.array(z.object({ x: z.number(), y: z.number(), width: z.number(), anchor: z.enum(['top', 'middle', 'bottom']), align: z.enum(['left', 'center', 'right']), size: z.number() })),
            why: z.string(),
        }),
    ),
});

/** Adjusts the text boxes of photo slides to the real photos. Returns new blocks per slide index (text unchanged). */
export async function placeText(ctx: RunContext, plan: SlidePlan, photos: { index: number; png: string }[]): Promise<Map<number, TextBlock[]>> {
    const out = new Map<number, TextBlock[]>();
    if (!photos.length) return out;
    const safe = ctx.config.slides.safeArea;
    const content: ContentPart[] = [
        {
            type: 'text',
            text: `Place the text on each photo of a TikTok slideshow. Coordinates are fractions of the 1080x1920 frame: x is the box's left edge, y is where its anchor edge sits, width is the box width, size is the font size as a fraction of the frame width. The text is bold white with a black outline.

Rules: never put text over a face, a person's body or the main subject; use calm, even areas (sky, wall, floor, blur). Stay inside TikTok's safe area: x >= ${safe.left}, x + width <= ${(1 - safe.right).toFixed(2)}, box top >= ${safe.top}, box bottom <= ${(1 - safe.bottom).toFixed(2)}. Keep the hook big; only shrink text when the space really needs it. Keep each slide's block order and count. If the planned position is already good, return it unchanged.`,
        },
    ];
    for (const p of photos) {
        const slide = plan.slides.find((s) => s.index === p.index);
        if (!slide) continue;
        content.push({ type: 'text', text: `Slide ${p.index} (${slide.role}). Planned blocks: ${JSON.stringify(slide.text.map(({ text, x, y, width, anchor, align, size, maxLines }) => ({ text, x, y, width, anchor, align, size, maxLines })))}` }, await jpegPart(p.png, 432));
    }
    const { data } = await claudeStructured(ctx, { system: 'You are a meticulous social media designer placing text on photos.', content, schema: PlaceSchema, label: 'slides place text', maxTokens: 6000 });
    for (const s of data.slides) {
        const planned = plan.slides.find((x) => x.index === s.index)?.text ?? [];
        if (s.blocks.length !== planned.length) continue;
        out.set(s.index, planned.map((b, i) => clampBlock({ ...b, ...(s.blocks[i] as object) })));
    }
    return out;
}

const VerdictSchema = z.enum(['pass', 'warn', 'fail']);

export const SlideReviewSchema = z.object({
    slides: z.array(
        z.object({
            index: z.number().int(),
            readable: VerdictSchema.describe('Text easy to read at phone size against its background'),
            textPlacement: VerdictSchema.describe('fail when text covers a face or the main subject'),
            typos: z.array(z.string()).describe('Misspellings or text that differs from the plan; empty if none'),
            followsPlan: VerdictSchema,
            looksReal: VerdictSchema.describe('Would a viewer believe the photo is a real phone photo someone posted? fail for an obvious AI, stock or render look (waxy skin, perfect symmetry, glow, too clean); pass for screenshot slides'),
            organic: VerdictSchema.describe('fail when the slide reads like an ad: "link in bio", download or sign-up asks, a product pitch. One passing, friend-style mention of the product inside a tip is fine.'),
            artifacts: z.array(z.string()).describe('AI tells: warped hands or bodies, garbled lettering, impossible objects'),
            artifactSeverity: z.enum(['none', 'minor', 'serious']),
            evidence: z.string(),
            regenerate: z.boolean().describe('True when the photo itself should be made again'),
            fixHint: z.string(),
        }),
    ),
    setFlow: z.object({ verdict: VerdictSchema, evidence: z.string().describe('Does the hook make you swipe, does each slide deliver, does the set look like one post') }),
    summary: z.string(),
});
export type SlideReview = z.infer<typeof SlideReviewSchema>;

export async function reviewSlides(ctx: RunContext, plan: SlidePlan, slides: { index: number; png: string }[]): Promise<{ review: SlideReview; model: string }> {
    const mascot = ctx.config.slides.mascot;
    const characterRule = plan.mode === 'character' && mascot ? ` This is a character post: every "character" slide must show the same mascot, ${mascot.description}, in the style "${mascot.style}". For those slides, looksReal grades whether the mascot is on-model and cleanly drawn (fail if it's a different character, has extra limbs, or its colours or headband change), not photo realism.` : '';
    const content: ContentPart[] = [
        {
            type: 'text',
            text: `QA a TikTok photo slideshow before anyone sees it. Grade each slide against its plan and the rules: text readable at phone size, never over a face or the main subject, spelled exactly as planned, no AI artifacts, photos that pass as real phone photos, nothing that reads like an ad, and the app shown only through real screenshots. Then judge the set: does slide 1 make you swipe, does each slide deliver, does it look like one post (shared look: ${plan.look}). Be strict but fair; "warn" is for things a viewer might notice, "fail" for things that would make us not post it.${characterRule}`,
        },
    ];
    for (const s of slides) {
        const p = plan.slides.find((x) => x.index === s.index);
        content.push({ type: 'text', text: `Slide ${s.index} (${p?.role}: ${p?.purpose}). Planned text: ${JSON.stringify(p?.text.map((b) => b.text))}. Background: ${p?.background.source}.` }, await jpegPart(s.png, 540));
    }
    const { data, model } = await claudeStructured(ctx, { system: 'You are a demanding social media editor reviewing a slideshow before it is posted.', content, schema: SlideReviewSchema, label: 'slides qa', maxTokens: 8000 });
    return { review: data, model };
}

export const worst = (vs: Verdict[]): Verdict => (vs.includes('fail') ? 'fail' : vs.includes('warn') ? 'warn' : 'pass');
