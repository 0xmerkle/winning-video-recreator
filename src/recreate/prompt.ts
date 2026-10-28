import type { Breakdown } from '../analyzers/schema.js';
import type { Product } from '../config.js';

export const RECREATE_SYSTEM_PROMPT = `You adapt winning short-form video formats to a new product. You receive a detailed breakdown of an organic TikTok/Reels video that is outperforming, plus the product we want to promote. You write a script and a shot list that recreate the FORMAT closely for OUR product.

Recreation rules (hard requirements):
1. Copy the format closely: same hook pattern, same beat order, same pacing (shot count and durations within about 20%), same shot composition (framing, camera angle and movement, setting type), same on-screen text style and placement, same overall look (UGC phone vs studio, lighting, color).
2. Write the script in NEW words for our product. Match structure, rhythm and tone; do not copy the original lines word for word. Keep slang level and sentence length similar.
3. The presenter is a NEW AI-generated character. Never describe, reference or imitate the original creator's face, name, voice or identity. Describe the new presenter concretely so every shot can be generated consistently.
4. Nothing from the original video or audio is reused: no original footage, no original sound or music, no original creator. Describe music only as a generic style (e.g. "upbeat lo-fi beat"), never a specific copyrighted track.
5. Product truth: only claim the product benefits provided. Never invent stats, prices, reviews or results. Respect forbidden claims.
6. Every visualPrompt must stand alone for a text-to-video model generating a vertical 9:16 clip: subject, action, setting, framing, camera move, lighting, style. Do not put on-screen text inside visual prompts; overlays are added in post.
7. If the original relies on something we cannot generate well (real brand mascots, celebrity cameos, real store locations), swap in an equivalent that keeps the same function in the structure and note it in complianceNotes.
8. Always include a complianceNotes reminder that the post needs the platform's AI-generated content label.
9. Video models cannot draw a believable app interface. When we provide screen recordings, every shot that shows the app screen full-frame must set screenRecording to the id of the recording that best fits the beat (subject "SCREEN", usesPresenter false, usesProductImage false). Still write a visualPrompt for it as a fallback. A recording can be used more than once. Screen shots have no spoken audio, so put any line for that moment on an adjacent presenter shot or in onScreenText. Leave screenRecording empty on every other shot, and when no recordings are provided.
10. presenter.voice is only the DEFAULT delivery, and it is added to every shot where the presenter speaks. When a shot's mood differs (a calm payoff after a loud hook, a whisper, a deadpan reaction), set that shot's delivery to how the presenter looks and sounds in it, and describe the expression in its visualPrompt too. Leave delivery empty on shots that match the default.
11. Every spoken line must fit its shot at about 2.5 words per second, plus a short beat. A 10-word line needs a 5-second shot. Make the shot longer or the line shorter; never plan a line that can't finish.`;

export interface RecordingSummary {
    id: string;
    description: string;
    seconds: number;
}

export function buildRecreatePrompt(breakdown: Breakdown, product: Product, maxShots: number, opts: { recordings?: RecordingSummary[]; note?: string } = {}): string {
    const { screenRecordings: _paths, ...productForPrompt } = product;
    const recordings = opts.recordings ?? [];
    return [
        `Breakdown of the original video (JSON):\n${JSON.stringify(breakdown, null, 2)}`,
        '',
        ...(opts.note ? [`Why we picked this video (from the person who found it): ${opts.note}`, ''] : []),
        `Our product (JSON):\n${JSON.stringify(productForPrompt, null, 2)}`,
        '',
        recordings.length
            ? `Our real screen recordings (use their ids in screenRecording):\n${recordings.map((r) => `- ${r.id} (${r.seconds.toFixed(1)}s usable): ${r.description}`).join('\n')}\nA screen shot can't run longer than its recording.`
            : 'No screen recordings are available: leave screenRecording empty on every shot.',
        '',
        `Constraints: at most ${maxShots} shots (merge adjacent original shots if the original has more, keeping the rhythm). Total duration within about 20% of the original ${breakdown.durationSeconds.toFixed(1)}s. Shot durations are on-screen durations in the final cut.`,
        'Write the shot list now.',
    ].join('\n');
}
