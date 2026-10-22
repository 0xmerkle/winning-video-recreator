import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import type { Config } from './config.js';
import { consoleLogger, type Logger } from './lib/log.js';
import type { CostEntry } from './types.js';

/**
 * Everything a stage needs. Each stage reads its inputs from and writes its outputs to `dir`
 * (runs/<runId>/), so any stage can be re-run on its own.
 */
export interface RunContext {
    runId: string;
    dir: string;
    config: Config;
    log: Logger;
}

export const RUNS_ROOT = 'runs';

export function newRunId(name: string, now = new Date()): string {
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'run';
    return `${stamp}-${slug}`;
}

export async function createRun(config: Config, opts: { runId?: string; root?: string; log?: Logger } = {}): Promise<RunContext> {
    const runId = opts.runId ?? newRunId(config.name);
    const dir = resolve(opts.root ?? RUNS_ROOT, runId);
    await mkdir(dir, { recursive: true });
    const ctx: RunContext = { runId, dir, config, log: opts.log ?? consoleLogger };
    await writeJson(ctx, 'config.json', config);
    return ctx;
}

/** Opens an existing run. The config passed in wins (so you can change render mode etc. and re-run a stage). */
export async function openRun(runId: string, config: Config, opts: { root?: string; log?: Logger } = {}): Promise<RunContext> {
    const dir = resolve(opts.root ?? RUNS_ROOT, runId);
    if (!existsSync(dir)) throw new Error(`Run not found: ${dir}`);
    const ctx: RunContext = { runId, dir, config, log: opts.log ?? consoleLogger };
    await writeJson(ctx, 'config.json', config);
    return ctx;
}

export async function latestRunId(root = RUNS_ROOT): Promise<string | null> {
    if (!existsSync(root)) return null;
    const entries = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    return entries.sort().at(-1) ?? null;
}

export const runPath = (ctx: RunContext, ...parts: string[]) => join(ctx.dir, ...parts);

/** Folder for one selected video's outputs: runs/<runId>/videos/<safe id>/ */
export function videoDir(ctx: RunContext, videoId: string): string {
    return runPath(ctx, 'videos', safeId(videoId));
}

export const safeId = (id: string) => id.replace(/[^A-Za-z0-9_-]+/g, '_');

export async function writeJson(ctx: RunContext, rel: string, data: unknown): Promise<string> {
    const path = runPath(ctx, rel);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, `${JSON.stringify(data, null, 2)}\n`);
    return path;
}

export async function writeText(ctx: RunContext, rel: string, text: string): Promise<string> {
    const path = runPath(ctx, rel);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, text);
    return path;
}

export async function readJson<T>(ctx: RunContext, rel: string): Promise<T> {
    const path = runPath(ctx, rel);
    if (!existsSync(path)) throw new Error(`Missing artifact ${rel} in ${ctx.dir}. Run the earlier stage first.`);
    return JSON.parse(await readFile(path, 'utf8')) as T;
}

export async function readJsonIfExists<T>(ctx: RunContext, rel: string): Promise<T | null> {
    const path = runPath(ctx, rel);
    return existsSync(path) ? (JSON.parse(await readFile(path, 'utf8')) as T) : null;
}

// ---- cost ledger -----------------------------------------------------------

export async function readCosts(ctx: RunContext): Promise<CostEntry[]> {
    return (await readJsonIfExists<CostEntry[]>(ctx, 'costs.json')) ?? [];
}

let ledgerLock: Promise<unknown> = Promise.resolve();

export async function addCost(ctx: RunContext, entry: Omit<CostEntry, 'at'>): Promise<void> {
    const op = ledgerLock.then(async () => {
        const costs = await readCosts(ctx);
        costs.push({ at: new Date().toISOString(), ...entry, usd: Number(entry.usd.toFixed(4)) });
        await writeJson(ctx, 'costs.json', costs);
    });
    ledgerLock = op.catch(() => {});
    await op;
}

export function sumCosts(costs: CostEntry[], filter?: (c: CostEntry) => boolean): number {
    return costs.filter(filter ?? (() => true)).reduce((total, c) => total + c.usd, 0);
}
