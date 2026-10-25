/**
 * Speech checks from a word-level transcript (faster-whisper via scripts/transcribe.py). Loudness can't tell
 * a line from gym noise, and can't hear an unplanned scream; a transcript can. Used when WVR_WHISPER_PYTHON
 * points at a Python with faster-whisper; otherwise QA falls back to the loudness checks.
 */
import { resolve } from 'node:path';

import { exec } from '../lib/ffmpeg.js';

export interface Word {
    word: string;
    start: number;
    end: number;
}

export function whisperPython(): string | null {
    return process.env.WVR_WHISPER_PYTHON || null;
}

export async function transcribeWords(clip: string, python: string): Promise<{ words: Word[]; duration: number }> {
    const { stdout } = await exec(python, [resolve('scripts/transcribe.py'), clip]);
    return JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as { words: Word[]; duration: number };
}

const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');

export interface LineCheck {
    /** Every word of the planned line was heard, in order. */
    complete: boolean;
    /** Seconds from the line's last word to the clip's end (negative or tiny means it was cut). */
    tailSeconds: number | null;
    /** Words heard that aren't in the line, e.g. an unplanned scream. */
    extra: string[];
    heard: string;
}

/** Compares a planned line with what was actually said in the clip. */
export function checkLine(line: string, words: Word[], clipSeconds: number): LineCheck {
    const want = line.split(/\s+/).map(norm).filter(Boolean);
    const heard = words.map((w) => ({ ...w, n: norm(w.word) })).filter((w) => w.n);
    let i = 0;
    let lastEnd: number | null = null;
    const matched = new Set<number>();
    for (const [k, w] of heard.entries()) {
        if (i < want.length && w.n === want[i]) {
            matched.add(k);
            lastEnd = w.end;
            i++;
        }
    }
    // Long runs of one letter ("aaaaaa", "ahhhh") are vocal sounds, worth flagging when a shot should be calm.
    const extra = heard.filter((w, k) => !matched.has(k)).map((w) => w.word);
    return {
        complete: want.length > 0 && i === want.length,
        tailSeconds: lastEnd === null ? null : Number((clipSeconds - lastEnd).toFixed(2)),
        extra,
        heard: heard.map((w) => w.word).join(' '),
    };
}
