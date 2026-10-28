import { z } from 'zod';

export const PlannedShotSchema = z.object({
    index: z.number().int().describe('1-based'),
    sourceShotIndex: z.number().int().describe('Which shot of the original this mirrors (0 if new)'),
    beat: z.string().describe('Beat label this shot serves, same labels as the breakdown'),
    durationSeconds: z.number().describe('Target on-screen duration of the shot in the final cut, matching the original pacing'),
    framing: z.string(),
    camera: z.string().describe('Angle and movement'),
    setting: z.string(),
    subject: z.string().describe('Who/what is on screen. Use "PRESENTER" for the AI presenter, "PRODUCT" for the product.'),
    action: z.string(),
    visualPrompt: z
        .string()
        .describe('Self-contained text-to-video prompt for this shot: subject, action, setting, framing, camera move, lighting, look ("shot on iPhone, UGC, vertical 9:16"). No on-screen text in the prompt. Describe the presenter only by the presenter description, never by reference to the original creator.'),
    onScreenText: z.string().describe('The literal overlay text for this shot, exactly as it should appear on screen (one static overlay, at most ~15 words), in the same style as the original. Never directions, timing notes or arrows. Word-by-word dialogue captions are not supported: leave empty for those shots. Empty if none.'),
    voiceoverLine: z.string().describe('What the presenter says (or voiceover) during this shot, new words for our product. Empty if silent.'),
    delivery: z
        .string()
        .describe("How the presenter looks and sounds in THIS shot (expression, energy, tone), e.g. 'calm, deadpan, quiet, small dry smile'. Set it whenever this shot's mood differs from the presenter's default voice; it replaces that default for this shot. Empty to use the default."),
    transition: z.string().describe('Transition into this shot (hard cut, jump cut, whip, etc.)'),
    usesProductImage: z.boolean().describe('True when the product must look exactly like the reference images (packshot, in-hand, app screen).'),
    usesPresenter: z.boolean(),
    screenRecording: z
        .string()
        .describe('Id of one of our real screen recordings to use for this shot instead of generated video, when the shot shows the app screen full-frame. Empty for every other shot.'),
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
            .describe('A NEW AI presenter, described concretely for consistent generation (age range, style, wardrobe, hair, vibe). Must not resemble or be modeled on the original creator.'),
        voice: z.string().describe("The presenter's DEFAULT voice and delivery across the video, matching the original energy. Shots whose mood differs set their own delivery."),
    }),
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
