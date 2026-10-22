import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

import { readCosts, readJson, type RunContext, safeId, sumCosts, writeText } from './run.js';
import { analyzeStage } from './stages/analyze.js';
import { downloadStage } from './stages/download.js';
import { rankStage } from './stages/rank.js';
import { recreateStage } from './stages/recreate.js';
import { renderStage } from './stages/render.js';
import { scrapeStage } from './stages/scrape.js';
import type { RankedVideo } from './types.js';

export const STAGES = ['scrape', 'rank', 'download', 'analyze', 'recreate', 'render'] as const;
export type StageName = (typeof STAGES)[number];

export async function runStage(ctx: RunContext, stage: StageName, opts: { only?: string } = {}): Promise<void> {
    switch (stage) {
        case 'scrape':
            await scrapeStage(ctx);
            break;
        case 'rank':
            await rankStage(ctx);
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
export async function runAll(ctx: RunContext, opts: { from?: StageName } = {}): Promise<string> {
    const start = opts.from ? STAGES.indexOf(opts.from) : 0;
    for (const stage of STAGES.slice(start)) {
        ctx.log.info(`== ${stage} ==`);
        await runStage(ctx, stage);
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
Apify ${by('apify')} · OpenRouter (Claude) ${by('openrouter')} · TwelveLabs ${by('twelvelabs')} · Higgsfield ${by('higgsfield')} · **total ${sumCosts(costs).toFixed(2)}**

Before posting: review each script, add the platform's AI-generated content label, and post manually. Nothing is posted automatically.
`;
    await writeText(ctx, 'summary.md', md);
    return md;
}
