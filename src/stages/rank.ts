import { rankVideos, selectDistinct } from '../ranking/score.js';
import { rankedTableConsole, rankedTableMarkdown } from '../ranking/table.js';
import { readJson, type RunContext, writeJson, writeText } from '../run.js';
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
export async function rankStage(ctx: RunContext): Promise<RankOutput> {
    const videos = await readJson<Video[]>(ctx, 'scrape/videos.json');
    const { kept, excluded } = filterCandidates(videos, ctx);
    // The outlier score uses each account's median over everything scraped, not only the kept videos,
    // so pinned/filtered posts still count toward "what's normal" for that account.
    const ranked = rankVideos(kept, { weights: ctx.config.ranking.weights, normalizeWithin: ctx.config.ranking.normalizeWithin, medianPool: videos });
    const selected = selectDistinct(ranked, ctx.config.topN);
    await writeJson(ctx, 'rank/ranked.json', ranked);
    await writeJson(ctx, 'rank/selected.json', selected);
    await writeJson(ctx, 'rank/excluded.json', excluded);
    const md = [
        `# Ranked videos (${ranked.length})`,
        '',
        `Weights: \`${JSON.stringify(ctx.config.ranking.weights)}\` · percentiles within: **${ctx.config.ranking.normalizeWithin}** · top ${ctx.config.topN} selected (cross-posts of an already selected video are skipped).`,
        '',
        'Score = weighted mean of per-feature percentiles (0–100). L:C = likes per comment, S:C = shares per comment, Outlier = views ÷ account median views. Eng. rate basis: fol = followers, views = views.',
        '',
        rankedTableMarkdown(ranked, selected),
        '',
        excluded.length ? `Excluded: ${excluded.map((e) => `${e.id} (${e.reason})`).join(', ')}` : '',
    ].join('\n');
    await writeText(ctx, 'rank/ranked.md', md);
    ctx.log.info(`Ranked ${ranked.length} videos (excluded ${excluded.length}); selected ${selected.map((s) => `#${s.rank}`).join(', ')}\n${rankedTableConsole(ranked, selected)}`);
    return { ranked, selected, excluded };
}
