import type { PlannedShot } from './schema.js';

/** Speaking pace for short-form UGC (words per second) and the beat added around a line. */
export const WORDS_PER_SECOND = 2.5;
const BEAT_SECONDS = 0.6;

/** The shortest a shot can be and still fit its spoken line, in whole seconds (video models generate whole seconds). */
export function secondsForLine(line: string): number {
    const words = line.trim().split(/\s+/).filter(Boolean).length;
    return words ? Math.ceil(words / WORDS_PER_SECOND + BEAT_SECONDS) : 0;
}

/**
 * Lengthens speaking shots that are too short for their line, so the model doesn't cut the line off mid-word.
 * Lines living in the visual prompt (quoted, after "says") count too. Returns the shots and what changed.
 */
export function fitLines(shots: PlannedShot[]): { shots: PlannedShot[]; changed: string[] } {
    const changed: string[] = [];
    const out = shots.map((s) => {
        if (s.screenRecording) return s;
        const quoted = s.voiceoverLine.trim() || (s.visualPrompt.match(/says[^"]*"([^"]+)"/i)?.[1] ?? '');
        const need = secondsForLine(quoted);
        if (!need || s.durationSeconds >= need) return s;
        changed.push(`shot ${s.index}: ${s.durationSeconds}s -> ${need}s for a ${quoted.trim().split(/\s+/).length}-word line`);
        return { ...s, durationSeconds: need };
    });
    return { shots: out, changed };
}
