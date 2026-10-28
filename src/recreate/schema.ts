import { z } from 'zod';

export const PlannedShotSchema = z.object({
    index: z.number().int().describe('1-based'),
    sourceShotIndex: z.number().int().describe('Which shot of the original this mirrors (0 if new)'),
    beat: z.string().describe('Beat label this shot serves, same labels as the breakdown'),
    durationSeconds: z.number().describe('Target on-screen duration of the shot in the final cut, matching the original pacing'),
    framing: z.string(),
    camera: z.string().describe('The physical camera, copied from the original: lens (0.5x ultra-wide, 1x, selfie), who holds it, height, and how it moves in plain words ("phone held low at table level by a player, swung quickly to the next person"). Never smooth, slow, cinematic, gimbal or dolly unless the original is.'),
    setting: z.string(),
    subject: z.string().describe('Who/what is on screen. Use "PRESENTER" for the AI presenter, "PRODUCT" for the product.'),
    action: z.string(),
    firstFrame: z
        .string()
        .describe('The exact opening image of the shot, as a still photo: camera position and lens, who is where in frame (left, right, foreground, cut off by the edge), what each person holds and where they look, what is on the table, where the product sits and which way its label faces. Name cast members by name. One still moment, no motion.'),
    lastFrame: z
        .string()
        .describe('Only when the camera pans, swings or walks to a different person or part of the room: the still where the move lands, written like firstFrame (usually the next shot\'s opening). Empty string when the camera stays on the same subjects.'),
    visualPrompt: z
        .string()
        .describe('What changes over the clip, as timed beats from that first frame: "0-1.5s: ..., 1.5-3s: ...". The camera move in plain words, then 1-3 physical actions. Name cast members by name; looks and the set are added automatically. Actions, not emotions. No on-screen text. Never reference the original creator.'),
    onScreenText: z.string().describe('The literal overlay text for this shot, exactly as it should appear on screen (one static overlay, at most ~15 words), in the same style as the original. Never directions, timing notes or arrows. Word-by-word dialogue captions are not supported: leave empty for those shots. Empty if none.'),
    voiceoverLine: z.string().describe('What the presenter says (or voiceover) during this shot, new words for our product. Empty if silent.'),
    transition: z.string().describe('Transition into this shot (hard cut, jump cut, whip, etc.)'),
    usesProductImage: z.boolean().describe('True when the product must look exactly like the reference images (packshot, in-hand, app screen).'),
    usesPresenter: z.boolean(),
    inFrame: z.array(z.string()).describe('Names of the cast members visible in this shot. Only these get described and referenced.'),
    speaker: z.string().describe('Name of the cast member who says voiceoverLine, or empty string for voiceover or silence'),
    talksToCamera: z.boolean().describe('True only if the speaker addresses the lens, as in the original. In skits and games people talk to each other.'),
});

export const CastMemberSchema = z.object({
    name: z.string().describe('Short first name used in firstFrame, visualPrompt, inFrame and speaker'),
    tag: z.string().describe('3-6 word visual tag the video model can match on screen, e.g. "woman in gray sweatshirt and glasses". Names mean nothing to a video model; this replaces the name in motion prompts.'),
    look: z.string().describe('Concrete, ordinary appearance for consistent generation, starting with woman or man: age, build, skin, hair, everyday clothes. Not a model; a real person. Must not resemble the original creator.'),
    demeanor: z.string().describe('How they carry themselves, in understated terms (e.g. "dry, speaks quietly, smiles with her mouth closed"). No "dramatic", "bubbly", "giggly".'),
});

export const ShotListSchema = z.object({
    title: z.string(),
    concept: z.string().describe('One paragraph: the original format and how it maps onto our product'),
    hook: z.object({
        spokenLine: z.string(),
        onScreenText: z.string(),
        pattern: z.string().describe('Same hook pattern as the original'),
    }),
    presenter: z.object({
        description: z
            .string()
            .describe('One line summarizing the cast (the details go in `cast`). Must not resemble or be modeled on the original creator.'),
        voice: z.string().describe('Voice and delivery in plain words, at the original\'s real energy (usually conversational)'),
    }),
    cast: z.array(CastMemberSchema).describe('Every person who appears, one entry each. Same count and roles as the original.'),
    set: z.string().describe('The one location, written once and reused for every shot: a real, lived-in room with specific clutter (phones, chargers, cups, a jacket on a chair). Not clean, airy, minimal or aesthetic.'),
    textStyle: z.string().describe('On-screen text style to reproduce (font look, color, box, position)'),
    script: z.string().describe('The full adapted script as it would be read, in our own words'),
    shots: z.array(PlannedShotSchema),
    caption: z.string().describe('Post caption for our account'),
    hashtags: z.array(z.string()),
    cta: z.string(),
    complianceNotes: z.array(z.string()).describe('Anything the user should check: claims, AI-content label reminder, music licensing, etc.'),
});

export type ShotList = z.infer<typeof ShotListSchema>;
export type PlannedShot = z.infer<typeof PlannedShotSchema>;

export interface StoredShotList {
    videoId: string;
    writer: string;
    model: string | null;
    createdAt: string;
    shotList: ShotList;
}
