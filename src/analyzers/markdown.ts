import type { RankedVideo } from '../types.js';
import type { StoredBreakdown } from './schema.js';

const t = (s: number) => `${s.toFixed(1)}s`;
const q = (s: string) => (s ? `"${s}"` : '—');

export function renderBreakdownMarkdown(stored: StoredBreakdown, ranked: RankedVideo): string {
    const b = stored.breakdown;
    const v = ranked.video;
    const s = ranked.signals;
    return `# Why it works: @${v.handle} (${v.platform})

Source: ${v.url}
Rank #${ranked.rank} · score ${ranked.score} · ${s.views.toLocaleString()} views · outlier ${s.outlierScore.toFixed(2)}x account median · L:C ${s.likeCommentRatio.toFixed(1)} · S:C ${s.shareCommentRatio?.toFixed(2) ?? 'n/a'} · engagement ${(s.engagementRate * 100).toFixed(2)}% of ${s.engagementBasis}
Analyzer: ${stored.analyzer}${stored.model ? ` (${stored.model})` : ''} · ${stored.createdAt}${stored.notes?.length ? ` · ${stored.notes.join('; ')}` : ''}

## Summary
${b.summary}

**Format:** ${b.format}
**Reusable pattern:** ${b.reusablePattern}

## Hook (${t(b.hook.startSeconds)}–${t(b.hook.endSeconds)})
- Pattern: ${b.hook.pattern}
- Spoken: ${q(b.hook.spokenLine)}
- On-screen text: ${q(b.hook.onScreenText)}
- Visual: ${b.hook.visual}
- Why it stops the scroll: ${b.hook.whyItStopsTheScroll}

## Beats
| Time | Beat | What happens | Spoken | On-screen text |
|---|---|---|---|---|
${b.beats.map((x) => `| ${t(x.startSeconds)}–${t(x.endSeconds)} | ${x.label} | ${x.description} | ${q(x.spokenLine)} | ${q(x.onScreenText)} |`).join('\n')}

## Shots (${b.pacing.shotCount}, avg ${b.pacing.averageShotSeconds.toFixed(1)}s)
| # | Time | Framing | Camera | Setting | Subject / action | On-screen text | Transition |
|---|---|---|---|---|---|---|---|
${b.shots.map((x) => `| ${x.index} | ${t(x.startSeconds)}–${t(x.endSeconds)} | ${x.framing} | ${x.cameraAngle}; ${x.cameraMovement}${x.lens ? `; ${x.lens}; held by ${x.cameraOperator}; ${x.cameraHeight}` : ''} | ${x.setting} | ${x.subject}: ${x.action} | ${q(x.onScreenText)}${x.textStyle ? ` (${x.textStyle})` : ''} | ${x.transitionIn} |`).join('\n')}

**Pacing:** ${b.pacing.description}

## Audio and voice
- Voice: ${b.audio.voiceType} — ${b.audio.voiceStyle}
- Music: ${b.audio.music || '—'}
- SFX: ${b.audio.soundEffects || '—'}

## Look
- Style: ${b.visualLook.style}
- Color and light: ${b.visualLook.colorAndLight}
- Captions: ${b.visualLook.captionsStyle}${b.visualLook.realism ? `\n- Real-footage cues: ${b.visualLook.realism}` : ''}
- Presenter: ${b.presenter.present ? b.presenter.archetype : 'none'}

## Product and CTA
- Promoted: ${b.product.whatIsPromoted} (first seen at ${t(b.product.firstAppearanceSeconds)}; ${b.product.howItIsShown})
- CTA: ${q(b.cta.text)} · ${b.cta.type} · ${b.cta.placement}

## Why it works
${b.whyItWorks.map((w) => `- ${w}`).join('\n')}
`;
}
