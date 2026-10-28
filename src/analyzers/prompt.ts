import type { RankedVideo } from '../types.js';

export const ANALYSIS_SYSTEM_PROMPT = `You are a short-form video strategist who reverse-engineers organic TikTok and Instagram Reels that promote products and apps.
You are given one video that is outperforming its account's usual results. Your job is to document its format precisely enough that a production team could recreate the same structure for a different product: the hook, the beat order, the pacing, every shot's composition, the on-screen text style and the overall look.

Rules:
- Describe what is actually there. Quote spoken lines and on-screen text verbatim when you can see or read them. If something is not observable (e.g. the audio when there is no transcript), say so briefly instead of guessing.
- Keep fields atomic: put values in value fields and the reasoning in whyItWorks / whyItStopsTheScroll.
- Describe people generically by role and vibe (e.g. "relatable young woman, casual hoodie, talks to camera"). Do not name, identify or describe distinguishing facial features of the creator; the recreation will use a different, AI-generated presenter.
- Timestamps are in seconds from the start of the video.
- For every shot, record how it was physically filmed (lens, who holds the phone, camera height, how fast and steady it moves) and where people look. A recreation that gets these wrong looks fake even when everything else matches.
- Report the acting at its real size. Real UGC is mostly natural: people talk to each other, half-smile, glance at the phone. Do not describe it as more dramatic than it is.
- whyItWorks should be specific to this video and grounded in its metrics (the outlier score and ratios show what the audience responded to).`;

export function buildAnalysisContext(ranked: RankedVideo, transcript: string | null, durationSeconds: number | null): string {
    const v = ranked.video;
    const s = ranked.signals;
    return [
        `Platform: ${v.platform} · account @${v.handle} · posted ${v.postedAt ?? 'unknown'} · duration ${(durationSeconds ?? v.durationSeconds ?? 0).toFixed(1)}s`,
        `Caption: ${v.caption || '(none)'}`,
        v.music ? `Sound: ${v.music}` : '',
        `Metrics: ${s.views} views, ${s.likes} likes, ${s.comments} comments, ${s.shares ?? 'n/a'} shares${v.saves !== null ? `, ${v.saves} saves` : ''}.`,
        `Signals: outlier ${s.outlierScore.toFixed(2)}x the account's median views (${Math.round(s.accountMedianViews)}), like:comment ${s.likeCommentRatio.toFixed(1)}, share:comment ${s.shareCommentRatio?.toFixed(2) ?? 'n/a'}, engagement rate ${(s.engagementRate * 100).toFixed(2)}% of ${s.engagementBasis}. Rank #${ranked.rank} with score ${ranked.score}.`,
        v.hasShopProduct ? 'The post has a TikTok Shop product attached.' : '',
        '',
        transcript ? `Transcript (from platform subtitles):\n${transcript}` : 'Transcript: not available.',
    ]
        .filter((line) => line !== '')
        .join('\n');
}
