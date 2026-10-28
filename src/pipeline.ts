import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import type { Config, Watchlist } from './config.js';
import type { Logger } from './lib/log.js';
import { createRun, readCosts, readJson, type RunContext, safeId, sumCosts, writeText } from './run.js';
import { analyzeStage } from './stages/analyze.js';
import { downloadStage } from './stages/download.js';
import { rankStage } from './stages/rank.js';
import { recreateStage } from './stages/recreate.js';
import { renderStage } from './stages/render.js';
import { scrapeStage } from './stages/scrape.js';
import { STATE_ROOT } from './state.js';
import type { RankedVideo } from './types.js';

export const STAGES = ['scrape', 'rank', 'download', 'analyze', 'recreate', 'render'] as const;
export type StageName = (typeof STAGES)[number];

export async function runStage(ctx: RunContext, stage: StageName, opts: { only?: string; stateRoot?: string } = {}): Promise<void> {
    switch (stage) {
        case 'scrape':
            await scrapeStage(ctx);
            break;
        case 'rank':
            await rankStage(ctx, opts);
            break;
        case 'download':
            await downloadStage(ctx);
            break;
        case 'analyze':
            await analyzeStage(ctx, opts);
            break;
        case 'recreate':
            await recreateStage(ctx, opts);
            break;
        case 'render':
            await renderStage(ctx, opts);
            break;
    }
}

/** Runs every stage in order, no approval steps, starting at `from` (to resume a run). */
export async function runAll(ctx: RunContext, opts: { from?: StageName; stateRoot?: string } = {}): Promise<string> {
    const start = opts.from ? STAGES.indexOf(opts.from) : 0;
    for (const stage of STAGES.slice(start)) {
        ctx.log.info(`== ${stage} ==`);
        await runStage(ctx, stage, { stateRoot: opts.stateRoot });
    }
    return writeSummary(ctx);
}

/** Writes runs/<id>/summary.md: selected videos, output paths and the cost ledger. */
export async function writeSummary(ctx: RunContext): Promise<string> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const costs = await readCosts(ctx);
    const rows = selected.map((r) => {
        const d = join(ctx.dir, 'videos', safeId(r.video.id));
        const has = (f: string) => (existsSync(join(d, f)) ? `[${f}](${relative(ctx.dir, join(d, f))})` : '—');
        return `| ${r.rank} | ${r.video.platform} @${r.video.handle} | ${r.score} | ${r.signals.outlierScore.toFixed(2)}x | ${has('breakdown.md')} | ${has('script.md')} | ${has('shotlist.json')} | ${has('final.mp4')} |`;
    });
    const by = (s: string) => sumCosts(costs, (c) => c.service === s).toFixed(2);
    const md = `# Run ${ctx.runId}

Config: ${ctx.config.name} · product: ${ctx.config.product.name} · analyzer: ${ctx.config.analyzer} · render: ${ctx.config.render.mode} (${ctx.config.render.model})

| Rank | Source | Score | Outlier | Breakdown | Script | Shot list | Video |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}

Full ranking: [rank/ranked.md](rank/ranked.md)

## Spend (USD, estimates where marked)
Apify ${by('apify')} · OpenRouter (Claude) ${by('openrouter')} · TwelveLabs ${by('twelvelabs')} · Sume ${by('sume')} · Higgsfield ${by('higgsfield')} · **total ${sumCosts(costs).toFixed(2)}**

Before posting: review each script, add the platform's AI-generated content label, and post manually. Nothing is posted automatically.
`;
    await writeText(ctx, 'summary.md', md);
    return md;
}

/** Scraping, analysis and script writing aren't capped by `budget.*`, so each run holds this much back from rendering. */
const nonRenderReserveUsd = (config: Config) => 0.25 + 0.25 * config.topN;

export interface WatchResult {
    config: string;
    runId?: string;
    selected: number;
    finals: string[];
    usd: number;
    note?: string;
}

/**
 * Runs every config in a watchlist, one fresh run each, under one total cap. Each run's Higgsfield cap is
 * clamped to what's left after earlier runs and a reserve for its other services; once the cap is used up,
 * remaining configs are skipped. Videos already recreated for a product are skipped by the rank stage, so
 * a quiet week costs only the scrape. Writes state/watch/<stamp>.md and returns it.
 */
export async function runWatchlist(
    watchlist: Watchlist,
    opts: { loadConfig: (path: string) => Promise<Config>; log: Logger; runsRoot?: string; stateRoot?: string },
): Promise<string> {
    const results: WatchResult[] = [];
    let spent = 0;
    for (const path of watchlist.configs) {
        let config: Config;
        try {
            config = await opts.loadConfig(path);
        } catch (error) {
            results.push({ config: path, selected: 0, finals: [], usd: 0, note: `invalid config: ${String(error)}` });
            continue;
        }
        const renderBudget = watchlist.maxUsdTotal - spent - nonRenderReserveUsd(config);
        if (renderBudget <= 0) {
            results.push({ config: path, selected: 0, finals: [], usd: 0, note: `skipped: $${spent.toFixed(2)} of the $${watchlist.maxUsdTotal} cap already spent` });
            continue;
        }
        config.budget.maxUsdPerRun = Math.min(config.budget.maxUsdPerRun, renderBudget);
        const ctx = await createRun(config, { root: opts.runsRoot, log: opts.log });
        let note: string | undefined;
        try {
            opts.log.info(`watch: ${path} -> run ${ctx.runId} (render cap $${config.budget.maxUsdPerRun.toFixed(2)})`);
            await runAll(ctx, { stateRoot: opts.stateRoot });
        } catch (error) {
            note = `failed: ${String(error)}`;
            opts.log.error(`watch: ${path} failed`, { error: String(error) });
        }
        const usd = sumCosts(await readCosts(ctx));
        spent += usd;
        const selected = existsSync(join(ctx.dir, 'rank/selected.json')) ? await readJson<RankedVideo[]>(ctx, 'rank/selected.json') : [];
        const finals = selected.map((r) => join(ctx.dir, 'videos', safeId(r.video.id), 'final.mp4')).filter((f) => existsSync(f));
        results.push({ config: path, runId: ctx.runId, selected: selected.length, finals, usd, note: note ?? (selected.length ? undefined : 'nothing new above the floor') });
    }

    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const md = [
        `# Watch ${stamp}`,
        '',
        `Spent **$${spent.toFixed(2)}** of the $${watchlist.maxUsdTotal} cap across ${results.length} config(s).`,
        '',
        '| Config | Run | New videos | Spend | Note |',
        '|---|---|---:|---:|---|',
        ...results.map((r) => `| ${r.config} | ${r.runId ?? '—'} | ${r.finals.length}/${r.selected} | $${r.usd.toFixed(2)} | ${r.note ?? ''} |`),
        '',
        ...results.flatMap((r) => r.finals.map((f) => `- ${relative(process.cwd(), f)}`)),
        '',
    ].join('\n');
    const dir = join(opts.stateRoot ?? STATE_ROOT, 'watch');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${stamp}.md`), md);
    return md;
}
