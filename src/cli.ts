#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { type Config, parseConfig, WatchlistSchema } from './config.js';
import { hasHiggsfieldKey, hasSecret, loadEnv } from './lib/env.js';
import { consoleLogger } from './lib/log.js';
import { runAll, runStage, runWatchlist, STAGES, type StageName, writeSummary } from './pipeline.js';
import { importBreakdown, reviewStage } from './stages/review.js';
import { createRun, latestRunId, openRun, readCosts, RUNS_ROOT, sumCosts } from './run.js';

const HELP = `winning-video-recreator (wvr)

Usage:
  npm run wvr -- <command> [options]

Commands:
  all                 Run every stage: scrape, rank, download, analyze, recreate, render
  scrape|rank|download|analyze|recreate|render
                      Run one stage (on --run <id>, or the latest run; scrape starts a new run)
  summary             Rewrite runs/<id>/summary.md
  status              Show which keys are set (never their values) and the latest run
  validate            Validate a config file
  copy <url> [url...]  Recreate these specific TikTok/Instagram videos for the config's product: scrape just
                      them, then download, analyze, recreate and render (no ranking floor)
  watch               Run every config in a watchlist (-w) under one total spending cap
  review              Lay out a selected video for Claude Code to analyze: frames every 0.5s on labeled
                      sheets, scene cuts, a local Whisper transcript (runs/<id>/videos/<v>/review/)
  import-breakdown    Validate and store a breakdown written in Claude Code (--only <videoId> --file <json>)

Options:
  -c, --config <path>   Config file (default: the run's saved config.json when working on an
                        existing run, otherwise config/example.json)
  -r, --run <id>        Existing run id under runs/ (default: latest for stage commands)
      --new             Force a new run for a stage command
      --from <stage>    With "all": resume from this stage on --run/latest
      --mode <m>        Override render.mode: mock | live
      --model <m>       Override render.model: wan-3.0 | seedance-2.5 (each renders into its own folder)
      --resolution <r>  Override render.resolution: 480p | 720p | 1080p
      --analyzer <a>    Override analyzer: auto | claude-frames | twelvelabs | stub
      --writer <w>      Override recreate.writer: auto | claude | stub
      --top <n>         Override topN
      --fixtures <path> Scrape from a normalized fixtures file instead of Apify
      --only <videoId>  Limit analyze/recreate/render to one video id (e.g. tiktok:123)
      --url <url>       Copy mode on scrape/all: scrape these post URLs instead of the accounts (repeatable)
  -w, --watchlist <path>  Watchlist JSON for "watch": { maxUsdTotal, configs: [paths] }
  -h, --help
`;

async function main(): Promise<void> {
    loadEnv();
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            config: { type: 'string', short: 'c' },
            run: { type: 'string', short: 'r' },
            new: { type: 'boolean', default: false },
            from: { type: 'string' },
            mode: { type: 'string' },
            model: { type: 'string' },
            resolution: { type: 'string' },
            analyzer: { type: 'string' },
            writer: { type: 'string' },
            top: { type: 'string' },
            fixtures: { type: 'string' },
            only: { type: 'string' },
            watchlist: { type: 'string', short: 'w' },
            file: { type: 'string' },
            url: { type: 'string', multiple: true },
            help: { type: 'boolean', short: 'h', default: false },
        },
    });
    const command = positionals[0];
    if (values.help || !command) {
        console.log(HELP);
        return;
    }

    if (command === 'status') {
        const keys = ['APIFY_TOKEN', 'OPENROUTER_API_KEY', 'TWELVELABS_API_KEY'].map((k) => `${k}: ${hasSecret(k) ? 'set' : 'missing'}`);
        keys.push(`SUME_API_KEY: ${hasSecret('SUME_API_KEY') ? 'set' : 'missing'} (render.provider sume, the default)`);
        keys.push(`HF_API_KEY: ${hasHiggsfieldKey() ? 'set' : 'missing'} (render.provider higgsfield)`);
        console.log(keys.join('\n'));
        const latest = await latestRunId();
        console.log(`latest run: ${latest ?? '(none)'}`);
        return;
    }

    if (command === 'watch') {
        if (!values.watchlist) throw new Error('watch needs -w <watchlist.json>');
        const watchlist = WatchlistSchema.parse(JSON.parse(await readFile(values.watchlist, 'utf8')));
        const loadConfig = async (path: string) => applyOverrides(parseConfig(JSON.parse(await readFile(path, 'utf8'))), values);
        console.log(`\n${await runWatchlist(watchlist, { loadConfig, log: consoleLogger })}`);
        return;
    }

    const configPath = await resolveConfigPath(command, values);
    const raw = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;
    // Copy mode: URLs from `copy <url...>` or --url replace the account scrape. Injected before parsing so a config
    // without accounts still validates.
    const urls = [...(command === 'copy' ? positionals.slice(1) : []), ...((values.url as string[] | undefined) ?? [])];
    if (urls.length) raw.scrape = { ...((raw.scrape as Record<string, unknown>) ?? {}), urls };
    const config: Config = applyOverrides(parseConfig(raw), values);
    if (command === 'validate') {
        console.log(`OK: ${configPath} (${config.accounts.length} accounts, topN ${config.topN}, render ${config.render.mode})`);
        return;
    }

    if (command === 'copy') {
        if (!urls.length) throw new Error('copy needs at least one TikTok or Instagram video URL');
        config.name = `${config.name}-copy`;
        const ctx = await createRun(config);
        ctx.log.info(`Copy run ${ctx.runId} for ${urls.length} URL(s) -> ${ctx.dir}`);
        console.log(`\n${await runAll(ctx)}`);
        return;
    }

    if (command === 'all') {
        const ctx = values.from || values.run ? await openRun(values.run ?? (await requireLatest()), config) : await createRun(config);
        const from = values.from as StageName | undefined;
        if (from && !STAGES.includes(from)) throw new Error(`--from must be one of ${STAGES.join(', ')}`);
        ctx.log.info(`Run ${ctx.runId} -> ${ctx.dir}`);
        console.log(`\n${await runAll(ctx, { from })}`);
        return;
    }

    if (command === 'review' || command === 'import-breakdown') {
        const ctx = await openRun(values.run ?? (await requireLatest()), config);
        if (command === 'review') {
            for (const pack of await reviewStage(ctx, { only: values.only })) console.log(`${pack.videoId}: ${pack.sheets.length} sheets, cuts at ${pack.sceneCuts.join(', ') || 'none'}s -> ${pack.dir}`);
        } else {
            if (!values.only || !values.file) throw new Error('import-breakdown needs --only <videoId> and --file <breakdown.json>');
            await importBreakdown(ctx, values.only, values.file);
        }
        return;
    }

    if (command === 'summary') {
        const ctx = await openRun(values.run ?? (await requireLatest()), config);
        console.log(await writeSummary(ctx));
        return;
    }

    if ((STAGES as readonly string[]).includes(command)) {
        const stage = command as StageName;
        const fresh = values.new || (stage === 'scrape' && !values.run);
        const ctx = fresh ? await createRun(config) : await openRun(values.run ?? (await requireLatest()), config);
        ctx.log.info(`Run ${ctx.runId}: ${stage}`);
        await runStage(ctx, stage, { only: values.only });
        await writeSummary(ctx).catch(() => undefined);
        const spent = sumCosts(await readCosts(ctx));
        ctx.log.info(`Done. Run spend so far: $${spent.toFixed(2)} (see ${ctx.dir}/costs.json)`);
        return;
    }

    console.error(`Unknown command: ${command}\n\n${HELP}`);
    process.exitCode = 1;
}

async function requireLatest(): Promise<string> {
    const id = await latestRunId();
    if (!id) throw new Error('No runs yet. Start with: npm run wvr -- all (or scrape).');
    return id;
}

/**
 * -c wins. Without it, a command that works on an existing run reuses that run's saved config.json, so
 * `rank`/`render` on a run never silently switch to the example config. New runs fall back to config/example.json.
 */
async function resolveConfigPath(command: string, v: Record<string, unknown>): Promise<string> {
    if (v.config) return v.config as string;
    const usesExistingRun = command === 'summary' || command === 'review' || command === 'import-breakdown' || (command === 'all' && Boolean(v.from || v.run)) || ((STAGES as readonly string[]).includes(command) && !v.new && !(command === 'scrape' && !v.run));
    if (usesExistingRun) {
        const runId = (v.run as string | undefined) ?? (await latestRunId());
        const saved = runId ? join(RUNS_ROOT, runId, 'config.json') : null;
        if (saved && existsSync(saved)) return saved;
    }
    return 'config/example.json';
}

function applyOverrides(config: Config, v: Record<string, unknown>): Config {
    const next = structuredClone(config);
    if (v.mode) next.render.mode = parseConfig({ ...next, render: { ...next.render, mode: v.mode } }).render.mode;
    if (v.model) next.render.model = parseConfig({ ...next, render: { ...next.render, model: v.model } }).render.model;
    if (v.resolution) next.render.resolution = parseConfig({ ...next, render: { ...next.render, resolution: v.resolution } }).render.resolution;
    if (v.analyzer) next.analyzer = parseConfig({ ...next, analyzer: v.analyzer }).analyzer;
    if (v.writer) next.recreate.writer = parseConfig({ ...next, recreate: { ...next.recreate, writer: v.writer } }).recreate.writer;
    if (v.top) next.topN = Number(v.top);
    if (v.fixtures) next.scrape.fixtures = v.fixtures as string;
    return next;
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});

