import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { soundSafeSeconds } from '../src/lib/ffmpeg.js';

let dir = '';

/** A 3s video whose audio is a tone from 0 to `toneUntil` seconds and silence after. */
function clip(name: string, toneUntil: number, total = 3): string {
    const path = join(dir, name);
    execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', `testsrc=size=180x320:rate=30:duration=${total}`,
        '-f', 'lavfi', '-i', `sine=frequency=300:duration=${toneUntil}`,
        '-filter_complex', `[1:a]apad=whole_dur=${total}[a]`, '-map', '0:v', '-map', '[a]',
        '-c:v', 'libx264', '-c:a', 'aac', '-t', String(total), path,
    ]);
    return path;
}

beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wvr-trim-'));
});

describe('soundSafeSeconds', () => {
    it('keeps the planned length when the sound has already stopped', async () => {
        expect(await soundSafeSeconds(clip('quiet.mp4', 2.0), 2.5)).toBe(2.5);
    });
    it('extends to the next pause when a line is still going at the trim point', async () => {
        const seconds = await soundSafeSeconds(clip('pause.mp4', 2.7), 2.5);
        expect(seconds).toBeGreaterThan(2.6);
        expect(seconds).toBeLessThan(2.9);
    });
    it('keeps the whole clip when the sound runs to its end', async () => {
        expect(await soundSafeSeconds(clip('loud.mp4', 3.0), 2.5)).toBeCloseTo(3.0, 1);
    });
    it('never extends by more than maxExtend', async () => {
        expect(await soundSafeSeconds(clip('long.mp4', 6, 6), 2.5, 1.5)).toBe(4);
    });
    it('leaves clips that are no longer than the plan alone', async () => {
        expect(await soundSafeSeconds(clip('short.mp4', 2.5, 2.5), 2.5)).toBe(2.5);
    });
});
