import { z } from 'zod';

/**
 * The one breakdown schema every analyzer returns. Field descriptions double as instructions for the
 * model (they are sent as JSON Schema with structured outputs). Keep fields atomic: a value in one
 * field, the explanation in another (lesson carried over from the reference project's prompts).
 */
export const ShotSchema = z.object({
    index: z.number().int().describe('1-based shot number in order'),
    startSeconds: z.number(),
    endSeconds: z.number(),
    framing: z.string().describe('Shot size: extreme close-up, close-up, medium close-up, medium, medium wide, wide, screen recording, product macro, etc.'),
    cameraAngle: z.string().describe('eye level, high angle, low angle, top-down, POV, over-the-shoulder, selfie arm-length, etc.'),
    cameraMovement: z.string().describe('static/tripod, handheld, push-in, pull-out, pan, whip pan, tracking, zoom punch-in, etc. Say how fast and how steady: "jittery handheld whip pan", "phone swung quickly between people", "locked off on a propped phone".'),
    lens: z.string().describe('Phone lens look: ultra-wide 0.5x (stretched edges, big foreground), normal 1x, front selfie camera, zoomed. Judge from distortion and depth.'),
    cameraOperator: z.string().describe('Who holds the camera: one of the people in the scene, an unseen friend, the subject at arm length (selfie), a propped phone or tripod.'),
    cameraHeight: z.string().describe('Where the lens sits relative to the subjects: tabletop level, chest height, eye level, above looking down, floor.'),
    gaze: z.string().describe('Where the people look: at each other, at the activity or product, briefly at the lens, straight into the lens the whole time.'),
    performance: z.string().describe('How big the expressions and gestures really are, with what people actually do: understated, natural, animated or exaggerated. Most real UGC is natural. Do not inflate.'),
    setting: z.string().describe('Location and set dressing, e.g. "bathroom mirror, warm vanity light"'),
    subject: z.string().describe('Who/what is on screen, described generically by role and appearance type. Never name or identify the creator.'),
    action: z.string().describe('What happens in the shot'),
    onScreenText: z.string().describe('Exact on-screen text/caption overlay in this shot, or empty string'),
    textStyle: z.string().describe('Look of the overlay text: font style, color, background box, position, animation. Empty if none.'),
    transitionIn: z.string().describe('How this shot starts: hard cut, jump cut, whip, match cut, zoom transition, etc.'),
    lighting: z.string(),
});

export const BeatSchema = z.object({
    startSeconds: z.number(),
    endSeconds: z.number(),
    label: z.string().describe('Role in the structure: hook, problem, agitation, reveal, demo, proof, social proof, objection, payoff, CTA, loop'),
    description: z.string(),
    spokenLine: z.string().describe('Verbatim spoken words in this beat, or empty string'),
    onScreenText: z.string().describe('Verbatim on-screen text in this beat, or empty string'),
});

export const BreakdownSchema = z.object({
    durationSeconds: z.number(),
    summary: z.string().describe('2-3 sentences: what the video is and how it sells or promotes'),
    format: z.string().describe('Name of the reusable format, e.g. "POV skit", "green-screen reaction", "3 reasons why", "before/after", "day in my life", "unboxing ASMR", "talking-head storytime", "app screen-record tutorial"'),
    hook: z.object({
        startSeconds: z.number(),
        endSeconds: z.number().describe('End of the hook, usually 1-3 seconds'),
        spokenLine: z.string().describe('Exact opening spoken line, or empty string'),
        onScreenText: z.string().describe('Exact opening on-screen text, or empty string'),
        visual: z.string().describe('What the viewer sees in the first 1-3 seconds'),
        pattern: z.string().describe('Hook pattern name, e.g. "relatable POV", "bold claim", "question", "pattern interrupt", "negative hook", "result first"'),
        whyItStopsTheScroll: z.string(),
    }),
    beats: z.array(BeatSchema),
    shots: z.array(ShotSchema),
    pacing: z.object({
        shotCount: z.number().int(),
        averageShotSeconds: z.number(),
        description: z.string().describe('Rhythm: how fast cuts come, where it slows down or speeds up'),
    }),
    audio: z.object({
        voiceType: z.string().describe('talking to camera, voiceover, text-to-speech voice, dialogue skit, no voice/music only, text only'),
        voiceStyle: z.string().describe('Tone, energy, pace and delivery of the voice'),
        music: z.string().describe('Music/trending sound description, or empty string'),
        soundEffects: z.string(),
    }),
    visualLook: z.object({
        style: z.string().describe('UGC phone footage, studio, green screen, screen recording, animation, mascot costume, etc.'),
        colorAndLight: z.string(),
        captionsStyle: z.string().describe('Auto-captions / native TikTok text / none, with look'),
        realism: z.string().describe('The imperfections that make it read as real phone footage: blown-out windows, auto-exposure shifts, motion blur, clutter on surfaces, people cut off by the frame edge, fingers in frame. Empty if it is polished studio footage.'),
    }),
    presenter: z.object({
        present: z.boolean(),
        archetype: z.string().describe('Generic role and vibe only (e.g. "relatable young adult, casual, talks fast"). No names, no identifying details.'),
    }),
    product: z.object({
        whatIsPromoted: z.string(),
        howItIsShown: z.string().describe('In hand, on screen, in use, before/after, screen recording, mascot, etc.'),
        firstAppearanceSeconds: z.number(),
    }),
    cta: z.object({
        text: z.string().describe('Exact CTA spoken or shown, or empty string'),
        placement: z.string().describe('Where/when the CTA appears'),
        type: z.string().describe('link in bio, TikTok Shop orange cart, download, comment prompt, follow, soft/implicit, none'),
    }),
    whyItWorks: z.array(z.string()).describe('Specific reasons this video outperformed, tied to moments in the video'),
    reusablePattern: z.string().describe('One-line template of the format someone could reuse for another product'),
});

export type Breakdown = z.infer<typeof BreakdownSchema>;
export type BreakdownShot = z.infer<typeof ShotSchema>;

/** Breakdown plus provenance, as stored in breakdown.json. */
export interface StoredBreakdown {
    videoId: string;
    analyzer: string;
    model: string | null;
    createdAt: string;
    sourceUrl: string;
    breakdown: Breakdown;
    notes?: string[];
}
