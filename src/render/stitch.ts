import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ffmpeg, probe } from '../lib/ffmpeg.js';
import { type OverlayPosition, renderTextOverlay } from './cards.js';

export interface StitchClip {
    path: string;
    /** On-screen duration in the final cut. The clip is trimmed (or frozen on its last frame) to this. */
    seconds: number;
    onScreenText: string;
    /** Skip this many seconds at the start of the file (screen recordings). */
    startSeconds?: number;
    /** Replace the clip's sound with silence (screen recordings carry taps and notification sounds). */
    mute?: boolean;
}

export interface StitchOptions {
    width: number;
    height: number;
    fps?: number;
    textStyle: string;
    /** Where burned-in text goes; 'auto' reads it from textStyle. */
    overlayPosition?: OverlayPosition | 'auto';
    burnText: boolean;
    workDir: string;
}

/** Normalizes one clip to WxH@fps, H.264 + AAC stereo 48k, exactly `seconds` long (adds silence if it has no audio). */
export async function normalizeClip(
    input: string,
    output: string,
    seconds: number,
    opts: Pick<StitchOptions, 'width' | 'height' | 'fps'> & { startSeconds?: number; mute?: boolean },
): Promise<void> {
    const info = await probe(input);
    const fps = opts.fps ?? 30;
    const start = opts.startSeconds ?? 0;
    const hasAudio = info.hasAudio && !opts.mute;
    const pad = Math.max(0, seconds - (info.durationSeconds - start) + 0.1);
    const vf = [
        `scale=${opts.width}:${opts.height}:force_original_aspect_ratio=increase`,
        `crop=${opts.width}:${opts.height}`,
        `fps=${fps}`,
        'setsar=1',
        ...(pad > 0 ? [`tpad=stop_mode=clone:stop_duration=${pad.toFixed(2)}`] : []),
        'format=yuv420p',
    ].join(',');
    const args = [...(start > 0 ? ['-ss', start.toFixed(3)] : []), '-i', input];
    if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    args.push(
        '-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0',
        '-vf', vf,
        '-af', 'aresample=48000,apad',
        '-t', seconds.toFixed(3),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
        '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '160k',
        '-movflags', '+faststart',
        output,
    );
    await ffmpeg(args);
}

/**
 * The text to burn in for a shot, or '' to skip it. Writers sometimes put directions ("Word-by-word
 * captions: ...") or whole transcripts in onScreenText; we only render short, literal overlays.
 */
export function overlayText(onScreenText: string): string {
    const text = onScreenText.trim();
    if (/\bcaptions?\b[^:]{0,40}:/i.test(text) || text.length > 120) return '';
    return text;
}

/**
 * Stitches clips in order and burns in on-screen text per shot (PNG overlays enabled only during
 * that shot's time window). Returns the output path.
 */
export async function stitch(clips: StitchClip[], output: string, opts: StitchOptions): Promise<string> {
    if (clips.length === 0) throw new Error('Nothing to stitch');
    const normalized: string[] = [];
    for (const [i, clip] of clips.entries()) {
        const out = join(opts.workDir, `norm-${String(i + 1).padStart(2, '0')}.mp4`);
        await normalizeClip(clip.path, out, clip.seconds, { ...opts, startSeconds: clip.startSeconds, mute: clip.mute });
        normalized.push(out);
    }
    const list = join(opts.workDir, 'concat.txt');
    await writeFile(list, normalized.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    const joined = join(opts.workDir, 'joined.mp4');
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

    const overlays: { png: string; start: number; end: number }[] = [];
    if (opts.burnText) {
        let t = 0;
        for (const [i, clip] of clips.entries()) {
            const text = overlayText(clip.onScreenText);
            if (text) {
                const png = join(opts.workDir, `text-${String(i + 1).padStart(2, '0')}.png`);
                await renderTextOverlay(png, text, { width: opts.width, height: opts.height, textStyle: opts.textStyle, position: opts.overlayPosition });
                overlays.push({ png, start: t, end: t + clip.seconds });
            }
            t += clip.seconds;
        }
    }
    if (overlays.length === 0) {
        await ffmpeg(['-i', joined, '-c', 'copy', '-movflags', '+faststart', output]);
        return output;
    }
    const args = ['-i', joined, ...overlays.flatMap((o) => ['-i', o.png])];
    const chain = overlays.map((o, i) => {
        const inLabel = i === 0 ? '[0:v]' : `[v${i}]`;
        const outLabel = i === overlays.length - 1 ? '[vout]' : `[v${i + 1}]`;
        return `${inLabel}[${i + 1}:v]overlay=0:0:enable='between(t,${o.start.toFixed(3)},${(o.end - 0.001).toFixed(3)})'${outLabel}`;
    });
    args.push('-filter_complex', chain.join(';'), '-map', '[vout]', '-map', '0:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'copy', '-movflags', '+faststart', output);
    await ffmpeg(args);
    return output;
}

/** Mock clip: a still card looped for `seconds`, with silent audio. */
export async function stillToClip(png: string, output: string, seconds: number, fps = 30): Promise<void> {
    await ffmpeg([
        '-loop', '1', '-i', png,
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-t', seconds.toFixed(3),
        '-vf', `fps=${fps},format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
        '-c:a', 'aac', '-shortest',
        output,
    ]);
}
