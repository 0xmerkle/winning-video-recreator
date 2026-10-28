import { z } from 'zod';

/** One piece of text on a slide. Positions are fractions of the 1080x1920 frame, so placement is exact and repeatable. */
export const TextBlockSchema = z.object({
    text: z.string().describe('The literal text, exactly as it should appear. Short lines; an emoji is fine when the format uses them.'),
    x: z.number().describe('Left edge of the text box, 0 = left of the frame, 1 = right'),
    y: z.number().describe('Vertical position of the anchor point, 0 = top of the frame, 1 = bottom'),
    width: z.number().describe('Box width as a fraction of the frame width'),
    anchor: z.enum(['top', 'middle', 'bottom']).describe('Which edge of the box sits at y'),
    align: z.enum(['left', 'center', 'right']),
    size: z.number().describe('Font size as a fraction of the frame width: about 0.085 for a hook, 0.06 for body text, 0.045 for small print. The renderer shrinks it to fit maxLines.'),
    maxLines: z.number().int().describe('Most lines this block may wrap to'),
});

export const SlideBackgroundSchema = z.object({
    source: z
        .enum(['pinterest-ref', 'generate', 'screenshot', 'character', 'character-app'])
        .describe('pinterest-ref: a NEW photo in the mood of Pinterest references; generate: a new photo from the prompt alone; screenshot: one of our real app screenshots; character: our mascot (character mode only); character-app: our mascot on the left presenting one of our real app screenshots shown in an iPhone on the right (character mode only)'),
    prompt: z.string().describe('For pinterest-ref and generate: the photo to make (subject, setting, light, framing). For character: what the mascot is doing (pose, expression, one or two props). No text or UI in it. Empty for screenshot.'),
    pinterestQuery: z.string().describe('For pinterest-ref: a short Pinterest search for the mood, phrased to find real phone photos people posted, e.g. "gym photo dump candid", "apartment gym iphone pic". Empty otherwise.'),
    screenshot: z.string().describe('For screenshot and character-app: the id of one of our screenshots. Empty otherwise.'),
    textSpace: z.enum(['top', 'middle', 'bottom']).describe('Where the photo keeps calm, empty space for the text (sky, wall, floor)'),
});

export const SlideSchema = z.object({
    index: z.number().int().describe('1-based'),
    role: z.enum(['hook', 'body', 'close']).describe('close: the last slide, which finishes the story (a last tip or a short takeaway), never a call to action'),
    purpose: z.string().describe('What this slide does in the story, in a few words'),
    background: SlideBackgroundSchema,
    text: z.array(TextBlockSchema).describe('Usually one block; at most three'),
});

export const SlidePlanSchema = z.object({
    title: z.string(),
    angle: z.string().describe('The ICP pain or desire this slideshow speaks to, and why it will land'),
    hookPattern: z.string().describe('The hook pattern, e.g. "things I wish I knew", "POV", "stop doing X"'),
    look: z.string().describe('One visual look shared by every photo so the set feels like one post: the kind of place, the time of day and light, the people in it. Ordinary real phone photos, never cinematic'),
    mode: z.enum(['photo', 'character']).describe('photo: real iPhone photos; character: our mascot on a plain background, teaching or telling a story'),
    textStyle: z.enum(['outline', 'box', 'plain', 'dark']).describe('dark: bold black text straight on a light background, for character mode; outline: white text with a thin black outline, for photos with calm space; box: black text on white rounded boxes, for busy photos or text-heavy posts; plain: smaller white text with only a soft shadow, the most common look on top slideshows, for darker or calmer photos'),
    slides: z.array(SlideSchema),
    caption: z.string().describe('Post caption for our account'),
    hashtags: z.array(z.string()),
    complianceNotes: z.array(z.string()).describe('Anything to check before posting: claims, AI-content label reminder'),
});

export type TextBlock = z.infer<typeof TextBlockSchema>;
export type Slide = z.infer<typeof SlideSchema>;
export type SlidePlan = z.infer<typeof SlidePlanSchema>;

export interface StoredSlidePlan {
    createdAt: string;
    model: string | null;
    topic: string;
    note: string;
    icp: string;
    /** Michael's standing style notes used for this plan. */
    style?: string;
    /** The slideshow this one copies the format of, when it's a remake. */
    source?: { url: string; handle: string; views: number; saves: number; mode: string; hookPattern: string };
    plan: SlidePlan;
}

/** Text placement actually used per slide: the plan's, adjusted to the real photo, or set by hand with `slides edit`. */
export interface SlideLayout {
    [slide: string]: { source: 'plan' | 'auto' | 'manual'; blocks: TextBlock[] };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Keeps a block inside the frame and the font in a sane range (strict outputs can't carry min/max). */
export function clampBlock(b: TextBlock): TextBlock {
    const width = clamp(b.width, 0.2, 1);
    return { ...b, text: b.text.trim(), width, x: clamp(b.x, 0, 1 - width), y: clamp(b.y, 0, 1), size: clamp(b.size, 0.03, 0.12), maxLines: Math.round(clamp(b.maxLines, 1, 8)) };
}
