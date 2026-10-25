import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import type { Product } from '../config.js';
import { probe } from '../lib/ffmpeg.js';
import type { Logger } from '../lib/log.js';
import type { PlannedShot } from '../recreate/schema.js';
import { RUNS_ROOT } from '../run.js';

/** A screen recording that exists on disk, with how many seconds are usable after its start offset. */
export interface UsableRecording {
    id: string;
    path: string;
    description: string;
    startSeconds: number;
    seconds: number;
}

/**
 * Screen recordings go straight into the output, so they must be the user's own footage: local files
 * outside runs/ (where downloaded creator videos live). Anything else is refused.
 */
export function assertOwnFootage(path: string, runsRoot = RUNS_ROOT): void {
    if (/^[a-z]+:\/\//i.test(path)) throw new Error(`Screen recordings must be local files you recorded, not URLs: ${path}`);
    const rel = relative(resolve(runsRoot), resolve(path));
    if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error(`Refusing to use a file from runs/ as a screen recording (runs/ holds downloaded creator videos): ${path}`);
}

/** The product's screen recordings that exist and have usable footage. Missing files are skipped with a warning. */
export async function usableRecordings(product: Product, log: Logger, runsRoot = RUNS_ROOT): Promise<UsableRecording[]> {
    const out: UsableRecording[] = [];
    const missing: string[] = [];
    for (const r of product.screenRecordings) {
        assertOwnFootage(r.path, runsRoot);
        if (!existsSync(r.path)) {
            missing.push(r.id);
            continue;
        }
        const seconds = (await probe(r.path)).durationSeconds - r.startSeconds;
        if (seconds < 0.5) {
            log.warn(`Screen recording "${r.id}" has no footage after ${r.startSeconds}s; skipped`);
            continue;
        }
        out.push({ id: r.id, path: r.path, description: r.description, startSeconds: r.startSeconds, seconds: Number(seconds.toFixed(2)) });
    }
    if (missing.length) log.warn(`${missing.length} screen recording(s) not found, so those beats will be generated: ${missing.join(', ')}`);
    return out;
}

/**
 * Cleans a writer's shot list against the recordings that exist: unknown ids are dropped (the shot falls back
 * to generated video), and screen shots are made presenter-free and no longer than their recording.
 */
export function applyRecordings(shots: PlannedShot[], recordings: UsableRecording[], log?: Logger): PlannedShot[] {
    const byId = new Map(recordings.map((r) => [r.id, r]));
    return shots.map((shot) => {
        const id = shot.screenRecording.trim();
        if (!id) return { ...shot, screenRecording: '' };
        const rec = byId.get(id);
        if (!rec) {
            log?.warn(`Shot ${shot.index}: unknown screen recording "${id}"; it will be generated instead`);
            return { ...shot, screenRecording: '' };
        }
        return { ...shot, screenRecording: id, usesPresenter: false, usesProductImage: false, durationSeconds: Math.min(shot.durationSeconds, rec.seconds) };
    });
}
