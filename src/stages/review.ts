/**
 * Agent review: the analysis path where Claude Code itself watches the video. `review` lays the video out for an
 * agent to read (frames every half second, labeled contact sheets, scene cuts, a word-timed transcript from local
 * Whisper), the agent writes a breakdown in the shared schema, and `importBreakdown` validates and stores it.
 * The TwelveLabs and claude-frames analyzers stay as they are; this is a third way to fill the same breakdown.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createCanvas, loadImage } from '@napi-rs/canvas';
import { z } from 'zod';

import { renderBreakdownMarkdown } from '../analyzers/markdown.js';
import { BreakdownSchema, type StoredBreakdown } from '../analyzers/schema.js';
import { exec, ffmpeg, probe } from '../lib/ffmpeg.js';
import { readJson, readJsonIfExists, type RunContext, safeId, videoDir, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';
import type { DownloadRecord } from './download.js';

const WHISPER_MODEL = 'mlx-community/whisper-large-v3-turbo';
const FRAME_STEP = 0.5;
const SHEET_COLS = 4;
const SHEET_ROWS = 3;

export interface ReviewPack {
    videoId: string;
    dir: string;
    durationSeconds: number;
    sheets: string[];
    sceneCuts: number[];
    transcript: string | null;
}

/** Prepares the review pack for each selected video (or one with `only`). Free: everything runs locally. */
export async function reviewStage(ctx: RunContext, opts: { only?: string } = {}): Promise<ReviewPack[]> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const manifest = (await readJsonIfExists<DownloadRecord[]>(ctx, 'download/manifest.json')) ?? [];
    const packs: ReviewPack[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const rec = manifest.find((m) => m.id === ranked.video.id);
        const video = rec?.path && existsSync(rec.path) ? rec.path : join(ctx.dir, 'download', `${safeId(ranked.video.id)}.mp4`);
        if (!existsSync(video)) {
            ctx.log.warn(`No downloaded video for ${ranked.video.id}; run the download stage first`);
            continue;
        }
        packs.push(await buildPack(ctx, ranked, video));
    }
    return packs;
}

async function buildPack(ctx: RunContext, ranked: RankedVideo, video: string): Promise<ReviewPack> {
    const dir = join(videoDir(ctx, ranked.video.id), 'review');
    const framesDir = join(dir, 'frames');
    await rm(dir, { recursive: true, force: true });
    await mkdir(framesDir, { recursive: true });
    const { durationSeconds } = await probe(video);

    // Frames every half second, small enough that a sheet of 12 stays readable.
    await ffmpeg(['-i', video, '-vf', `fps=${1 / FRAME_STEP},scale=360:-2`, '-q:v', '4', join(framesDir, '%04d.jpg')]);
    const frames = (await readdir(framesDir)).filter((f) => f.endsWith('.jpg')).sort();

    // Scene cuts, so the agent can tell cuts from camera moves.
    const { stderr } = await ffmpeg(['-i', video, '-vf', "select='gt(scene,0.3)',showinfo", '-f', 'null', '-'], { allowFail: true });
    const sceneCuts = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(Number(m[1]).toFixed(2)));

    // Contact sheets with the timestamp printed on every frame.
    const sheets: string[] = [];
    const per = SHEET_COLS * SHEET_ROWS;
    for (let s = 0; s * per < frames.length; s++) {
        const batch = frames.slice(s * per, (s + 1) * per);
        const first = await loadImage(join(framesDir, batch[0] as string));
        const w = first.width;
        const h = first.height;
        const canvas = createCanvas(w * SHEET_COLS, h * SHEET_ROWS);
        const g = canvas.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, canvas.width, canvas.height);
        for (const [i, f] of batch.entries()) {
            const img = await loadImage(join(framesDir, f));
            const x = (i % SHEET_COLS) * w;
            const y = Math.floor(i / SHEET_COLS) * h;
            g.drawImage(img, x, y, w, h);
            const t = (s * per + i) * FRAME_STEP;
            const cut = sceneCuts.some((c) => c > t - FRAME_STEP && c <= t);
            g.fillStyle = cut ? '#e11' : 'rgba(0,0,0,0.75)';
            g.fillRect(x, y, 112, 34);
            g.fillStyle = '#fff';
            g.font = 'bold 22px sans-serif';
            g.fillText(`${t.toFixed(1)}s${cut ? ' CUT' : ''}`, x + 8, y + 25);
        }
        const path = join(dir, `sheet-${String(s + 1).padStart(2, '0')}.jpg`);
        await writeFile(path, await canvas.encode('jpeg', 82));
        sheets.push(path);
    }

    const transcript = await transcribe(ctx, video, dir);
    const pack: ReviewPack = { videoId: ranked.video.id, dir, durationSeconds, sheets, sceneCuts, transcript };
    await writeFile(join(dir, 'pack.json'), JSON.stringify(pack, null, 2));
    ctx.log.info(`Review pack for ${ranked.video.id}: ${frames.length} frames on ${sheets.length} sheets, ${sceneCuts.length} cut(s), transcript ${transcript ? 'ready' : 'unavailable'} -> ${dir}`);
    return pack;
}

/** Word-timed transcript from local Whisper (mlx). Returns readable "[start-end] text" lines, or null if Whisper isn't available. */
async function transcribe(ctx: RunContext, video: string, dir: string): Promise<string | null> {
    if (!(await probe(video)).hasAudio) {
        ctx.log.warn('The video has no audio track; the review pack has frames only');
        return null;
    }
    const wav = join(dir, 'audio.wav');
    await ffmpeg(['-i', video, '-vn', '-ac', '1', '-ar', '16000', wav]);
    const jsonPath = join(dir, 'transcript.json');
    let stderr = '';
    try {
        const res = await exec('mlx_whisper', [wav, '--model', WHISPER_MODEL, '--output-format', 'json', '--word-timestamps', 'True', '--output-dir', dir, '--output-name', 'transcript'], { allowFail: true });
        stderr = res.stderr;
    } catch (error) {
        stderr = String(error); // not installed
    }
    if (!existsSync(jsonPath)) {
        ctx.log.warn('Local Whisper (mlx_whisper) failed or is not installed; the review pack has frames only', { stderr: stderr.slice(-300) });
        return null;
    }
    const data = JSON.parse(await readFile(jsonPath, 'utf8')) as { segments: { start: number; end: number; text: string }[] };
    const lines = data.segments.map((s) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}s] ${s.text.trim()}`).join('\n');
    await writeFile(join(dir, 'transcript.txt'), lines);
    return lines;
}

/**
 * Validates an agent-written breakdown against the shared schema and stores it as breakdown.json/.md, exactly
 * where the other analyzers write, so the recreate stage runs on it unchanged.
 */
export async function importBreakdown(ctx: RunContext, videoId: string, file: string, analyzer = 'claude-code'): Promise<StoredBreakdown> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const ranked = selected.find((r) => r.video.id === videoId);
    if (!ranked) throw new Error(`${videoId} is not in this run's selection`);
    const parsed = BreakdownSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 12).map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
        throw new Error(`Breakdown does not match the schema:\n${issues}`);
    }
    const rel = `videos/${safeId(videoId)}`;
    const stored: StoredBreakdown = { videoId, analyzer, model: null, createdAt: new Date().toISOString(), sourceUrl: ranked.video.url, breakdown: parsed.data, notes: ['written frame by frame in Claude Code from the review pack'] };
    await writeJson(ctx, `${rel}/breakdown.json`, stored);
    await writeText(ctx, `${rel}/breakdown.md`, renderBreakdownMarkdown(stored, ranked));
    ctx.log.info(`Imported breakdown for ${videoId} (${parsed.data.shots.length} shots, ${parsed.data.beats.length} beats)`);
    return stored;
}

/** JSON Schema of the breakdown, for the agent writing one by hand. */
export const breakdownSchemaForAgents = () => z.toJSONSchema(BreakdownSchema);
