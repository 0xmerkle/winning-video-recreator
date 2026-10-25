/**
 * Deterministic QA checks on a rendered video: things ffmpeg can measure, so they never depend on a model's
 * judgment. Each check maps to a criterion in .claude/skills/verify-tenk-video/criteria/.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { loadImage } from '@napi-rs/canvas';
import { createCanvas } from '@napi-rs/canvas';

import { ffmpeg, LOUD_DB, meanVolumeDb, probe } from '../lib/ffmpeg.js';
import { checkLine, transcribeWords, whisperPython } from './speech.js';
import type { PlannedShot } from '../recreate/schema.js';

export type Verdict = 'pass' | 'warn' | 'fail' | 'skip';

export interface CheckResult {
    id: string;
    criterion: string;
    verdict: Verdict;
    detail: string;
    shots?: number[];
}

/** Where each shot sits in the final cut, in seconds. */
export interface ShotSpan {
    index: number;
    start: number;
    end: number;
}

export function shotSpans(shots: Pick<PlannedShot, 'index' | 'durationSeconds'>[]): ShotSpan[] {
    let t = 0;
    return shots.map((s) => {
        const span = { index: s.index, start: t, end: t + s.durationSeconds };
        t += s.durationSeconds;
        return span;
    });
}

const shotsIn = (spans: ShotSpan[], from: number, to: number) => spans.filter((s) => s.start < to && s.end > from).map((s) => s.index);

/** Ranges ffmpeg reports for a detect filter (blackdetect / freezedetect / silencedetect) as [start, end] seconds. */
export function parseRanges(stderr: string, kind: 'black' | 'freeze' | 'silence'): [number, number][] {
    if (kind === 'black') return [...stderr.matchAll(/black_start:([0-9.]+)\s+black_end:([0-9.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const starts = [...stderr.matchAll(new RegExp(`${kind === 'freeze' ? 'freeze' : 'silence'}_start: ?([0-9.]+)`, 'g'))].map((m) => Number(m[1]));
    const ends = [...stderr.matchAll(new RegExp(`${kind === 'freeze' ? 'freeze' : 'silence'}_end: ?([0-9.]+)`, 'g'))].map((m) => Number(m[1]));
    return starts.map((s, i) => [s, ends[i] ?? Number.POSITIVE_INFINITY]);
}

/** The bounding box of non-transparent pixels in an overlay PNG, as fractions of the frame. */
export async function overlayBox(pngPath: string): Promise<{ top: number; bottom: number; left: number; right: number } | null> {
    const img = await loadImage(await readFile(pngPath));
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
    let top = height, bottom = -1, left = width, right = -1;
    for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
            if ((data[(y * width + x) * 4 + 3] ?? 0) > 16) {
                if (y < top) top = y;
                if (y > bottom) bottom = y;
                if (x < left) left = x;
                if (x > right) right = x;
            }
        }
    }
    return bottom < 0 ? null : { top: top / height, bottom: bottom / height, left: left / width, right: right / width };
}

/**
 * TikTok/Reels safe area for burned-in text: clear of the top bar and the bottom caption, and clear of the
 * right-side buttons (like, comment, share), which only run down the lower part of the right edge.
 */
export const SAFE_AREA = { top: 0.04, bottom: 0.78, left: 0.04, right: 0.96, rightButtons: { right: 0.88, fromTop: 0.35 } };

export function outsideSafeArea(box: { top: number; bottom: number; left: number; right: number }): boolean {
    const underButtons = box.bottom > SAFE_AREA.rightButtons.fromTop && box.right > SAFE_AREA.rightButtons.right;
    return box.top < SAFE_AREA.top || box.bottom > SAFE_AREA.bottom || box.left < SAFE_AREA.left || box.right > SAFE_AREA.right || underButtons;
}

export interface DeterministicInput {
    videoPath: string;
    shots: PlannedShot[];
    /** Render manifest shots (clip path, status), when the video is this render's own output. */
    manifestShots?: { index: number; status: string; clip: string }[];
    /** Overlay PNG per shot index, when the video is this render's own output. */
    overlays?: Map<number, string>;
}

export async function runDeterministicChecks(input: DeterministicInput): Promise<CheckResult[]> {
    const results: CheckResult[] = [];
    const spans = shotSpans(input.shots);
    const planSeconds = spans.at(-1)?.end ?? 0;
    const info = await probe(input.videoPath);

    // Length matches the plan.
    const drift = Math.abs(info.durationSeconds - planSeconds);
    results.push({
        id: 'duration', criterion: 'cutoffs',
        verdict: drift <= Math.max(0.5, planSeconds * 0.05) ? 'pass' : 'fail',
        detail: `video ${info.durationSeconds.toFixed(2)}s vs plan ${planSeconds.toFixed(2)}s`,
    });

    // Vertical 9:16.
    const ratio = info.width && info.height ? info.width / info.height : 0;
    results.push({
        id: 'aspect', criterion: 'cutoffs',
        verdict: Math.abs(ratio - 9 / 16) < 0.01 ? 'pass' : 'fail',
        detail: `${info.width}x${info.height}`,
    });

    // No placeholder cards from failed or skipped shots.
    if (input.manifestShots) {
        const bad = input.manifestShots.filter((s) => !['completed', 'cached', 'screen'].includes(s.status));
        results.push({
            id: 'placeholders', criterion: 'cutoffs',
            verdict: bad.length ? 'fail' : 'pass',
            detail: bad.length ? `placeholder shots: ${bad.map((s) => `${s.index} (${s.status})`).join(', ')}` : 'every shot is real footage',
            shots: bad.map((s) => s.index),
        });
    }

    // Black frames anywhere but the very end.
    const black = parseRanges((await ffmpeg(['-i', input.videoPath, '-vf', 'blackdetect=d=0.2:pix_th=0.10', '-an', '-f', 'null', '-'], { allowFail: true })).stderr, 'black')
        .filter(([s]) => s < info.durationSeconds - 0.3);
    results.push({
        id: 'black-frames', criterion: 'cutoffs',
        verdict: black.length ? 'fail' : 'pass',
        detail: black.length ? `black at ${black.map(([s, e]) => `${s.toFixed(1)}–${e.toFixed(1)}s`).join(', ')}` : 'none',
        shots: black.flatMap(([s, e]) => shotsIn(spans, s, e)),
    });

    // Frozen picture (a stalled or padded clip). Screen recordings can hold still on purpose.
    const screenShots = new Set(input.shots.filter((s) => s.screenRecording).map((s) => s.index));
    const frozen = parseRanges((await ffmpeg(['-i', input.videoPath, '-vf', 'freezedetect=n=0.003:d=1.0', '-an', '-f', 'null', '-'], { allowFail: true })).stderr, 'freeze')
        .map(([s, e]) => ({ s, e: Math.min(e, info.durationSeconds), shots: shotsIn(spans, s, Math.min(e, info.durationSeconds)).filter((i) => !screenShots.has(i)) }))
        .filter((f) => f.shots.length);
    results.push({
        id: 'frozen-frames', criterion: 'cutoffs',
        verdict: frozen.some((f) => f.e - f.s >= 2) ? 'fail' : frozen.length ? 'warn' : 'pass',
        detail: frozen.length ? `still picture at ${frozen.map((f) => `${f.s.toFixed(1)}–${f.e.toFixed(1)}s`).join(', ')}` : 'none',
        shots: [...new Set(frozen.flatMap((f) => f.shots))],
    });

    // Audio present and not mostly silent where someone should be talking.
    if (!info.hasAudio) {
        results.push({ id: 'audio', criterion: 'cutoffs', verdict: 'fail', detail: 'no audio stream' });
    } else {
        const silences = parseRanges((await ffmpeg(['-i', input.videoPath, '-af', 'silencedetect=n=-45dB:d=1.5', '-vn', '-f', 'null', '-'], { allowFail: true })).stderr, 'silence');
        const speaking = input.shots.filter((s) => s.voiceoverLine.trim() && !s.screenRecording);
        const mute = speaking.filter((s) => {
            const span = spans.find((x) => x.index === s.index) as ShotSpan;
            return silences.some(([a, b]) => a <= span.start + 0.2 && Math.min(b, info.durationSeconds) >= span.end - 0.2);
        });
        results.push({
            id: 'audio', criterion: 'cutoffs',
            verdict: mute.length ? 'fail' : 'pass',
            detail: mute.length ? `silent through shots that have a spoken line: ${mute.map((s) => s.index).join(', ')}` : 'audio present where lines are spoken',
            shots: mute.map((s) => s.index),
        });
    }

    // Lines cut off: from a transcript when Whisper is available, otherwise from loudness at the cut points.
    if (input.manifestShots) {
        const python = whisperPython();
        results.push(...(python ? await speechCutoffChecks(input.shots, input.manifestShots, python) : [await loudnessCutoffCheck(input.shots, input.manifestShots)]));
    } else {
        results.push({ id: 'audio-cutoff', criterion: 'cutoffs', verdict: 'skip', detail: 'needs the render manifest (raw clips)' });
    }

    // Burned-in text inside the platform's safe area.
    if (input.overlays && input.overlays.size) {
        const outside: string[] = [];
        for (const [index, png] of input.overlays) {
            const box = await overlayBox(png);
            if (!box) continue;
            if (outsideSafeArea(box)) {
                outside.push(`shot ${index} (${(box.top * 100).toFixed(0)}–${(box.bottom * 100).toFixed(0)}% down, ${(box.left * 100).toFixed(0)}–${(box.right * 100).toFixed(0)}% across)`);
            }
        }
        results.push({
            id: 'text-safe-area', criterion: 'text',
            verdict: outside.length ? 'fail' : 'pass',
            detail: outside.length ? `outside the safe area: ${outside.join(', ')}` : `${input.overlays.size} overlay(s) inside the safe area`,
        });
    } else {
        results.push({ id: 'text-safe-area', criterion: 'text', verdict: 'skip', detail: 'no overlay files for this video (not this render\'s own output)' });
    }
    return results;
}

type ManifestShot = NonNullable<DeterministicInput['manifestShots']>[number];

/** The line a shot speaks: its voiceoverLine, or one quoted after "says" in its visual prompt. */
export function spokenLine(shot: PlannedShot): string {
    return shot.voiceoverLine.trim() || (shot.visualPrompt.match(/says[^"]*"([^"]+)"/i)?.[1] ?? '');
}

/**
 * Transcript-based: was every planned line said in full inside the part of the clip that's kept, and was
 * anything else voiced (an unplanned scream)? This is the reliable check; loudness is the fallback.
 */
async function speechCutoffChecks(shots: PlannedShot[], manifest: ManifestShot[], python: string): Promise<CheckResult[]> {
    const cut: string[] = [];
    const tight: string[] = [];
    const extra: string[] = [];
    const cutShots: number[] = [];
    const extraShots: number[] = [];
    for (const shot of shots) {
        const m = manifest.find((x) => x.index === shot.index);
        const line = spokenLine(shot);
        if (!m || m.status === 'screen' || !line || !existsSync(m.clip)) continue;
        const { words } = await transcribeWords(m.clip, python);
        const kept = words.filter((w) => w.start < shot.durationSeconds);
        const r = checkLine(line, kept, shot.durationSeconds);
        if (!r.complete) {
            cut.push(`shot ${shot.index}: heard "${r.heard}" for "${line}"`);
            cutShots.push(shot.index);
        } else if ((r.tailSeconds ?? 1) < 0.15) {
            tight.push(`shot ${shot.index}: the line ends ${r.tailSeconds}s before the cut`);
        }
        if (r.extra.length) {
            extra.push(`shot ${shot.index}: "${r.extra.join(' ')}"`);
            extraShots.push(shot.index);
        }
    }
    return [
        {
            id: 'audio-cutoff', criterion: 'cutoffs',
            verdict: cut.length ? 'fail' : tight.length ? 'warn' : 'pass',
            detail: [...cut, ...tight].join('; ') || 'every planned line is said in full (transcript)',
            shots: cutShots,
        },
        {
            id: 'unplanned-voice', criterion: 'plan',
            verdict: extra.length ? 'warn' : 'pass',
            detail: extra.length ? `voiced but not in the line: ${extra.join('; ')}` : 'nothing voiced beyond the planned lines',
            shots: extraShots,
        },
    ];
}

/** Loudness-based fallback: sound still going at a trim point, or at the very end of a clip that has a line. */
async function loudnessCutoffCheck(shots: PlannedShot[], manifest: ManifestShot[]): Promise<CheckResult> {
    const cut: number[] = [];
    const spoken: number[] = [];
    const notes: string[] = [];
    for (const shot of shots) {
        const m = manifest.find((x) => x.index === shot.index);
        if (!m || m.status === 'screen' || !existsSync(m.clip)) continue;
        const clip = await probe(m.clip);
        if (!clip.hasAudio) continue;
        const line = spokenLine(shot);
        if (clip.durationSeconds - shot.durationSeconds >= 0.25) {
            const level = await meanVolumeDb(m.clip, shot.durationSeconds - 0.15, 0.3);
            if (level !== null && level > LOUD_DB) {
                cut.push(shot.index);
                if (line) spoken.push(shot.index);
                notes.push(`shot ${shot.index}: ${level.toFixed(0)} dB at its ${shot.durationSeconds.toFixed(1)}s cut (clip runs ${clip.durationSeconds.toFixed(1)}s)`);
            }
        } else if (line) {
            // Kept to the end and still loud there: the model may have stopped mid-line (or it's background noise).
            const level = await meanVolumeDb(m.clip, clip.durationSeconds - 0.25, 0.2);
            if (level !== null && level > -20) {
                cut.push(shot.index);
                notes.push(`shot ${shot.index}: still ${level.toFixed(0)} dB at the clip's end; the line may run past ${clip.durationSeconds.toFixed(1)}s (set WVR_WHISPER_PYTHON for a transcript check)`);
            }
        }
    }
    return {
        id: 'audio-cutoff', criterion: 'cutoffs',
        verdict: spoken.length ? 'fail' : cut.length ? 'warn' : 'pass',
        detail: notes.join('; ') || 'no clip is cut while sound is still playing',
        shots: cut,
    };
}
