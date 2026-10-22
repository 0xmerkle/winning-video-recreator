import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ffmpeg, probe } from '../lib/ffmpeg.js';

export interface Frame {
    path: string;
    seconds: number;
    reason: 'scene' | 'interval' | 'hook';
}

/**
 * Extract frames for vision analysis:
 *  - hook: every 0.5s across the first 3s (the hook matters most)
 *  - scene: ffmpeg scene-change detection (select='gt(scene,T)') to catch every cut
 *  - interval: one frame every N seconds as a backstop for long static shots
 * Then de-duplicate frames closer than 0.4s and cap to `maxFrames` (keeps hook + evenly thins the rest).
 */
export async function extractFrames(
    videoPath: string,
    outDir: string,
    opts: { maxFrames: number; width: number; sceneThreshold?: number; intervalSeconds?: number },
): Promise<Frame[]> {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const { durationSeconds } = await probe(videoPath);
    const scale = `scale=${opts.width}:-2`;

    // Scene changes. showinfo prints pts_time for each selected frame on stderr.
    const sceneDir = join(outDir, 'scene');
    await mkdir(sceneDir, { recursive: true });
    const { stderr } = await ffmpeg([
        '-i', videoPath,
        '-vf', `select='gt(scene,${opts.sceneThreshold ?? 0.3})',showinfo,${scale}`,
        '-fps_mode', 'vfr', '-q:v', '4',
        join(sceneDir, '%04d.jpg'),
    ], { allowFail: true }); // a single continuous take has no scene changes; ffmpeg then exits non-zero
    const sceneTimes = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]));
    const sceneFiles = (await readdir(sceneDir)).filter((f) => f.endsWith('.jpg')).sort();
    const frames: Frame[] = sceneFiles.map((f, i) => ({ path: join(sceneDir, f), seconds: sceneTimes[i] ?? 0, reason: 'scene' }));

    // Fixed timestamps: hook (0..3s every 0.5s) + interval.
    const interval = opts.intervalSeconds ?? Math.max(1, durationSeconds / 20);
    const fixed: { t: number; reason: Frame['reason'] }[] = [];
    for (let t = 0; t < Math.min(3, durationSeconds); t += 0.5) fixed.push({ t, reason: 'hook' });
    for (let t = 3; t < durationSeconds - 0.2; t += interval) fixed.push({ t, reason: 'interval' });
    for (const [i, { t, reason }] of fixed.entries()) {
        const path = join(outDir, `${reason}-${String(i).padStart(3, '0')}.jpg`);
        await ffmpeg(['-ss', t.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', scale, '-q:v', '4', path], { allowFail: true });
        frames.push({ path, seconds: t, reason });
    }

    // Merge, de-duplicate, cap.
    frames.sort((a, b) => a.seconds - b.seconds);
    const merged: Frame[] = [];
    for (const f of frames) {
        const last = merged.at(-1);
        if (last && f.seconds - last.seconds < 0.4 && f.reason !== 'hook') continue;
        merged.push(f);
    }
    if (merged.length <= opts.maxFrames) return merged;
    const hook = merged.filter((f) => f.seconds < 3);
    const rest = merged.filter((f) => f.seconds >= 3);
    const budget = Math.max(0, opts.maxFrames - hook.length);
    const step = rest.length / Math.max(1, budget);
    const thinned = Array.from({ length: budget }, (_, i) => rest[Math.floor(i * step)]).filter((f): f is Frame => Boolean(f));
    return [...hook, ...thinned];
}

/** Cut timestamps (seconds) from ffmpeg scene-change detection, without writing frames. */
export async function detectCuts(videoPath: string, threshold = 0.3): Promise<number[]> {
    const { stderr } = await ffmpeg(['-i', videoPath, '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'], { allowFail: true });
    return [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1])).filter((t) => t > 0.2);
}
