import { rankVideos, selectDistinct } from '../ranking/score.js';
import { rankedTableConsole, rankedTableMarkdown } from '../ranking/table.js';
import { readJson, type RunContext, writeJson, writeText } from '../run.js';
import { readRecreated, recreatedKey } from '../state.js';
import type { RankedVideo, Video } from '../types.js';

export interface RankOutput {
    ranked: RankedVideo[];
    selected: RankedVideo[];
    excluded: { id: string; reason: string }[];
}

export function filterCandidates(videos: Video[], ctx: Pick<RunContext, 'config'>, now = Date.now()): { kept: Video[]; excluded: RankOutput['excluded'] } {
    const r = ctx.config.ranking;
    const s = ctx.config.scrape;
    const excluded: RankOutput['excluded'] = [];
    const kept = videos.filter((v) => {
        const reason =
            !v.videoUrl ? 'no video url'
            : v.pick ? null // picked by hand: the user already judged it
            : s.skipPinned && v.isPinned ? 'pinned'
            : s.skipPaid && v.isPaid ? 'marked paid/boosted'
            : v.views < r.minViews ? `views < ${r.minViews}`
            : v.durationSeconds !== null && v.durationSeconds < r.minDurationSeconds ? 'too short'
            : v.durationSeconds !== null && v.durationSeconds > r.maxDurationSeconds ? 'too long'
            : r.maxAgeDays && v.postedAt && now - Date.parse(v.postedAt) > r.maxAgeDays * 86_400_000 ? 'too old'
            : null;
        if (reason) excluded.push({ id: v.id, reason });
        return !reason;
    });
    return { kept, excluded };
}

/** Stage 2: score and rank scraped videos. Writes rank/ranked.json, rank/ranked.md, rank/selected.json. */
export async function rankStage(ctx: RunContext, opts: { stateRoot?: string } = {}): Promise<RankOutput> {
    const videos = await readJson<Video[]>(ctx, 'scrape/videos.json');
    const { kept, excluded } = filterCandidates(videos, ctx);
    // The outlier score uses each account's median over everything scraped, not only the kept videos,
    // so pinned/filtered posts still count toward "what's normal" for that account.
    const ranked = rankVideos(kept, { weights: ctx.config.ranking.weights, normalizeWithin: ctx.config.ranking.normalizeWithin, medianPool: videos });
    const { minOutlier, skipRecreated } = ctx.config.ranking;
    const recreated = skipRecreated ? await readRecreated(opts.stateRoot) : {};
    const notEligible = new Map<string, string>();
    for (const r of ranked) {
        // A run never excludes its own renders, so re-ranking a finished run keeps its selection.
        const done = recreated[recreatedKey(ctx.config.product.name, r.video.id)];
        if (done && done.runId !== ctx.runId) notEligible.set(r.video.id, 'already recreated for this product');
        else if (!r.video.pick && r.signals.outlierScore < minOutlier) notEligible.set(r.video.id, `outlier ${r.signals.outlierScore.toFixed(2)}x < ${minOutlier}x`);
    }
    // Picked links are always selected and don't count toward topN; the scraped accounts fill topN on top of them.
    const eligible = ranked.filter((r) => !notEligible.has(r.video.id));
    const picks = eligible.filter((r) => r.video.pick);
    const selected = [...picks, ...selectDistinct(eligible.filter((r) => !r.video.pick), ctx.config.topN)];
    for (const [id, reason] of notEligible) excluded.push({ id, reason: `not selected: ${reason}` });
    await writeJson(ctx, 'rank/ranked.json', ranked);
    await writeJson(ctx, 'rank/selected.json', selected);
    await writeJson(ctx, 'rank/excluded.json', excluded);
    const md = [
        `# Ranked videos (${ranked.length})`,
        '',
        `Weights: \`${JSON.stringify(ctx.config.ranking.weights)}\` · percentiles within: **${ctx.config.ranking.normalizeWithin}** · top ${ctx.config.topN} selected (cross-posts of an already selected video are skipped)${picks.length ? `, plus ${picks.length} picked by link: ${picks.map((p) => p.video.id).join(', ')}` : ''}.`,
        '',
        'Score = weighted mean of per-feature percentiles (0–100). L:C = likes per comment, S:C = shares per comment, Outlier = views ÷ account median views. Eng. rate basis: fol = followers, views = views.',
        '',
        rankedTableMarkdown(ranked, selected),
        '',
        excluded.length ? `Excluded: ${excluded.map((e) => `${e.id} (${e.reason})`).join(', ')}` : '',
    ].join('\n');
    await writeText(ctx, 'rank/ranked.md', md);
    const skippedNote = notEligible.size ? ` (${notEligible.size} ranked but not eligible: already recreated or under the outlier floor)` : '';
    ctx.log.info(`Ranked ${ranked.length} videos (excluded ${excluded.length - notEligible.size})${skippedNote}; selected ${selected.length ? selected.map((s) => `#${s.rank}`).join(', ') : 'nothing new'}\n${rankedTableConsole(ranked, selected)}`);
    return { ranked, selected, excluded };
}
