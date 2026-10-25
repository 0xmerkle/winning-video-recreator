#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { type Config, parseConfig, WatchlistSchema } from './config.js';
import { hasHiggsfieldKey, hasSecret, loadEnv } from './lib/env.js';
import { consoleLogger } from './lib/log.js';
import { runAll, runStage, runWatchlist, STAGES, type StageName, writeSummary } from './pipeline.js';
import { createRun, latestRunId, openRun, readCosts, RUNS_ROOT, sumCosts } from './run.js';
import { parseLink } from './sources/links.js';
import { fixStage, renderFixMarkdown } from './stages/fix.js';
import { qaStage, renderQaMarkdown } from './stages/qa.js';

const HELP = `winning-video-recreator (wvr)

Usage:
  npm run wvr -- <command> [options]

Commands:
  all                 Run every stage: scrape, rank, download, analyze, recreate, render
  link <url> [url...] Recreate these TikTok/Instagram videos for the config's product: a new run with
                      only these links (the config's accounts are ignored), every stage
  scrape|rank|download|analyze|recreate|render
                      Run one stage (on --run <id>, or the latest run; scrape starts a new run)
  qa                  Verify a rendered video (deterministic checks + vision review); writes
                      videos/<id>/qa/<label>/qa.md. Exit code 2 when QA fails, 3 when blocked
  fix                 Rewrite only the shots QA flagged (videos/<id>/qa/<mode>/qa.json) with Claude, keeping
                      every other shot identical so its clip is reused. Backs up the shot list, prints the
                      changes and the re-render estimate. Never renders
  summary             Rewrite runs/<id>/summary.md
  status              Show which keys are set (never their values) and the latest run
  validate            Validate a config file
  watch               Run every config in a watchlist (-w) under one total spending cap

Options:
  -c, --config <path>   Config file (default: the run's saved config.json when working on an
                        existing run, otherwise config/example.json)
  -r, --run <id>        Existing run id under runs/ (default: latest for stage commands)
      --new             Force a new run for a stage command
      --from <stage>    With "all": resume from this stage on --run/latest
      --mode <m>        Override render.mode: mock | draft | final
      --analyzer <a>    Override analyzer: auto | claude-frames | twelvelabs | stub
      --writer <w>      Override recreate.writer: auto | claude | stub
      --top <n>         Override topN
      --fixtures <path> Scrape from a normalized fixtures file instead of Apify
      --only <videoId>  Limit analyze/recreate/render to one video id (e.g. tiktok:123)
      --note <text>     With "link": why the video works, passed to the script writer
      --video <path>    With "qa": check this file instead of the render's own final.mp4
      --shotlist <path> With "qa": grade against this shot list
      --label <name>    With "qa": evidence folder name (default: the render mode)
      --no-vision       With "qa": deterministic checks only (free)
      --shots <list>    With "fix": rewrite these shots (e.g. 2,3) instead of QA's list
      --force           With "fix": rewrite again although the shot list was already fixed from this QA
      --json            With "fix": print the result as JSON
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
            analyzer: { type: 'string' },
            writer: { type: 'string' },
            top: { type: 'string' },
            fixtures: { type: 'string' },
            only: { type: 'string' },
            note: { type: 'string' },
            video: { type: 'string' },
            shotlist: { type: 'string' },
            label: { type: 'string' },
            'no-vision': { type: 'boolean', default: false },
            shots: { type: 'string' },
            force: { type: 'boolean', default: false },
            json: { type: 'boolean', default: false },
            watchlist: { type: 'string', short: 'w' },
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
        keys.push(`HF_API_KEY: ${hasHiggsfieldKey() ? 'set' : 'missing'}`);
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
    let raw = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;
    // `link` replaces the config's sources with the given URLs, so a links-only config (no accounts) is valid input.
    if (command === 'link') raw = { ...raw, accounts: [], links: positionals.slice(1).map((url) => ({ url, note: (values.note as string | undefined) ?? '' })) };
    const config: Config = applyOverrides(parseConfig(raw), values);
    if (command === 'validate') {
        console.log(`OK: ${configPath} (${config.accounts.length} accounts, topN ${config.topN}, render ${config.render.mode})`);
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

    if (command === 'link') {
        if (!config.links.length) throw new Error('link needs at least one TikTok or Instagram URL');
        const linked = config;
        linked.links.forEach((l) => parseLink(l)); // fail fast on a bad URL, before a run folder exists
        const ctx = await createRun(linked);
        ctx.log.info(`Run ${ctx.runId} -> ${ctx.dir} (${linked.links.length} link(s), product ${linked.product.name})`);
        console.log(`\n${await runAll(ctx)}`);
        return;
    }

    if (command === 'qa') {
        const ctx = await openRun(values.run ?? (await requireLatest()), config);
        const mode = (values.mode as 'mock' | 'draft' | 'final' | undefined) ?? undefined;
        const reports = await qaStage(ctx, { only: values.only, mode, videoPath: values.video, shotlistPath: values.shotlist, label: values.label, vision: !values['no-vision'] });
        for (const r of reports) console.log(`\n${renderQaMarkdown(r)}`);
        process.exitCode = reports.some((r) => r.outcome === 'blocked') ? 3 : reports.some((r) => r.outcome === 'fail') ? 2 : 0;
        return;
    }

    if (command === 'fix') {
        const ctx = await openRun(values.run ?? (await requireLatest()), config);
        const mode = values.mode === 'final' ? 'final' : 'draft';
        const shots = values.shots ? values.shots.split(',').map((x) => Number(x.trim())).filter(Number.isInteger) : undefined;
        const results = await fixStage(ctx, { only: values.only, mode, shots, force: values.force });
        console.log(values.json ? JSON.stringify(results, null, 2) : results.map(renderFixMarkdown).join('\n\n'));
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
    const usesExistingRun = command === 'summary' || command === 'qa' || command === 'fix' || (command === 'all' && Boolean(v.from || v.run)) || ((STAGES as readonly string[]).includes(command) && !v.new && !(command === 'scrape' && !v.run));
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

