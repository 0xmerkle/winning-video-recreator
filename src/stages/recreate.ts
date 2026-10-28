import type { StoredBreakdown } from '../analyzers/schema.js';
import { claudeStructured } from '../lib/claude.js';
import { hasSecret } from '../lib/env.js';
import { buildRecreatePrompt, RECREATE_SYSTEM_PROMPT } from '../recreate/prompt.js';
import { type ShotList, ShotListSchema, type StoredShotList } from '../recreate/schema.js';
import { stubShotList } from '../recreate/stub.js';
import { applyRecordings, usableRecordings } from '../render/screens.js';
import { fitLines } from '../recreate/lines.js';
import { readJson, type RunContext, safeId, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';

export function renderScriptMarkdown(stored: StoredShotList, ranked: RankedVideo): string {
    const s = stored.shotList;
    const total = s.shots.reduce((t, x) => t + x.durationSeconds, 0);
    return `# ${s.title}

Recreates the format of ${ranked.video.url} (@${ranked.video.handle}, ${ranked.video.platform}) for our product.
Writer: ${stored.writer}${stored.model ? ` (${stored.model})` : ''} · ${s.shots.length} shots · ~${total.toFixed(1)}s

## Concept
${s.concept}

## Hook
- Pattern: ${s.hook.pattern}
- Spoken: "${s.hook.spokenLine}"
- On-screen: "${s.hook.onScreenText}"

## Presenter (new AI character)
${s.presenter.description}

Voice: ${s.presenter.voice}

## Script
${s.script}

## Shot by shot
${s.shots
    .map(
        (x) => `### ${x.index}. ${x.beat} · ${x.durationSeconds.toFixed(1)}s · ${x.framing}
- Camera: ${x.camera} · transition in: ${x.transition}
- Setting: ${x.setting}
- On screen: ${x.screenRecording ? `screen recording **${x.screenRecording}** (real footage)` : `${x.subject} — ${x.action}`}
- Text overlay: ${x.onScreenText ? `"${x.onScreenText}"` : '—'}
- Line: ${x.voiceoverLine ? `"${x.voiceoverLine}"` : '—'}${x.delivery ? `\n- Delivery: ${x.delivery}` : ''}`,
    )
    .join('\n\n')}

Text style: ${s.textStyle}

## Post
Caption: ${s.caption}

Hashtags: ${s.hashtags.join(' ')}

CTA: ${s.cta}

## Check before posting
${s.complianceNotes.map((n) => `- ${n}`).join('\n')}
`;
}

/** Stage 5: breakdown + product -> adapted script and shot list. Writes videos/<id>/script.md and shotlist.json. */
export async function recreateStage(ctx: RunContext, opts: { only?: string } = {}): Promise<StoredShotList[]> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const { writer, maxShots } = ctx.config.recreate;
    const useClaude = writer === 'claude' || (writer === 'auto' && hasSecret('OPENROUTER_API_KEY'));
    if (writer === 'claude' && !hasSecret('OPENROUTER_API_KEY')) throw new Error('recreate.writer=claude needs OPENROUTER_API_KEY');
    const recordings = await usableRecordings(ctx.config.product, ctx.log);
    const out: StoredShotList[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const rel = `videos/${safeId(ranked.video.id)}`;
        const { breakdown } = await readJson<StoredBreakdown>(ctx, `${rel}/breakdown.json`);
        let shotList: ShotList;
        let model: string | null = null;
        if (useClaude) {
            ctx.log.info(`Writing script for ${ranked.video.id} with Claude`);
            const res = await claudeStructured(ctx, {
                system: RECREATE_SYSTEM_PROMPT,
                content: [{ type: 'text', text: buildRecreatePrompt(breakdown, ctx.config.product, maxShots, { recordings, note: ranked.video.pick?.note }) }],
                schema: ShotListSchema,
                label: `recreate ${ranked.video.id}`,
            });
            shotList = res.data;
            model = res.model;
        } else {
            ctx.log.info(`Writing script for ${ranked.video.id} with the stub writer (no OPENROUTER_API_KEY)`);
            shotList = stubShotList(breakdown, ctx.config.product, maxShots, recordings);
        }
        const trimmed = shotList.shots.slice(0, maxShots).map((s, i) => ({ ...s, index: i + 1, durationSeconds: Math.max(0.8, s.durationSeconds) }));
        const fitted = fitLines(applyRecordings(trimmed, recordings, ctx.log));
        if (fitted.changed.length) ctx.log.info(`Lengthened shots so their lines fit: ${fitted.changed.join('; ')}`);
        shotList.shots = fitted.shots;
        const stored: StoredShotList = { videoId: ranked.video.id, writer: useClaude ? 'claude' : 'stub', model, createdAt: new Date().toISOString(), shotList };
        await writeJson(ctx, `${rel}/shotlist.json`, stored);
        await writeText(ctx, `${rel}/script.md`, renderScriptMarkdown(stored, ranked));
        out.push(stored);
    }
    return out;
}
