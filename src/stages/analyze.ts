import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { pickAnalyzer, renderBreakdownMarkdown, stubAnalyzer, type AnalyzerInput } from '../analyzers/index.js';
import type { StoredBreakdown } from '../analyzers/schema.js';
import { readJson, readJsonIfExists, type RunContext, safeId, videoDir, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';
import type { DownloadRecord } from './download.js';

/** Stage 4: analyze each selected video into the shared schema. Writes videos/<id>/breakdown.{json,md}. */
export async function analyzeStage(ctx: RunContext, opts: { only?: string } = {}): Promise<StoredBreakdown[]> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const manifest = (await readJsonIfExists<DownloadRecord[]>(ctx, 'download/manifest.json')) ?? [];
    const out: StoredBreakdown[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const rec = manifest.find((m) => m.id === ranked.video.id);
        const transcript = rec?.transcriptPath && existsSync(rec.transcriptPath) ? await readFile(rec.transcriptPath, 'utf8') : ranked.video.transcript;
        const input: AnalyzerInput = {
            ranked,
            videoPath: rec?.path && existsSync(rec.path) ? rec.path : null,
            transcript: transcript ?? null,
            workDir: videoDir(ctx, ranked.video.id),
        };
        let analyzer = pickAnalyzer(ctx.config.analyzer, input);
        ctx.log.info(`Analyzing ${ranked.video.id} with ${analyzer.name}`);
        let result;
        try {
            result = await analyzer.analyze(ctx, input);
        } catch (error) {
            if (ctx.config.analyzer !== 'auto') throw error;
            ctx.log.warn(`${analyzer.name} failed; falling back to stub`, { error: String(error) });
            analyzer = stubAnalyzer;
            result = await analyzer.analyze(ctx, input);
        }
        const stored: StoredBreakdown = {
            videoId: ranked.video.id,
            analyzer: analyzer.name,
            model: result.model,
            createdAt: new Date().toISOString(),
            sourceUrl: ranked.video.url,
            breakdown: result.breakdown,
            notes: result.notes,
        };
        const rel = `videos/${safeId(ranked.video.id)}`;
        await writeJson(ctx, `${rel}/breakdown.json`, stored);
        await writeText(ctx, `${rel}/breakdown.md`, renderBreakdownMarkdown(stored, ranked));
        out.push(stored);
    }
    return out;
}
