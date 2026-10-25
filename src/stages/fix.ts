/**
 * Fix stage: rewrite only the shots QA flagged, from QA's evidence and fix hints, so a re-render regenerates
 * just those shots. Claude rewrites each flagged shot's visualPrompt, action and delivery. Everything else in
 * the shot list (presenter, script, every other shot) stays byte-identical, so the other clips keep their
 * request hash and the next render reuses them for free. Backs up the previous shot list. Never renders.
 */
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import type { StoredBreakdown } from '../analyzers/schema.js';
import { claudeStructured } from '../lib/claude.js';
import { hasSecret } from '../lib/env.js';
import { fitLines } from '../recreate/lines.js';
import type { PlannedShot, ShotList, StoredShotList } from '../recreate/schema.js';
import { buildShotRequest } from '../render/models.js';
import { readCosts, readJson, readJsonIfExists, type RunContext, safeId, sumCosts, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';
import type { QaReport } from './qa.js';
import { renderScriptMarkdown } from './recreate.js';
import { estimateFromTable } from './render.js';

export const FIX_SYSTEM_PROMPT = `You repair single shots of a short-form video plan after a QA review of the rendered draft. You get the full shot list, the flagged shots, and what QA saw in each one. For each flagged shot, rewrite only its visualPrompt, action and delivery so that a text-to-video model (with native audio) gets it right next time.

Rules:
1. Keep the shot's job: same beat, framing, camera, setting, duration, spoken line and on-screen text. Fix what QA saw going wrong, nothing else.
2. delivery is always set on a fixed shot: how the presenter looks and sounds in THIS shot. It replaces the presenter's default voice for the shot, so if the default voice carries the wrong energy (a scream, shouting, laughing), delivery must say the opposite plainly, e.g. "calm, deadpan, quiet, no screaming, no laughing". Say the same mood in the visualPrompt too.
3. Spell out what must not happen when QA saw it happen: an unplanned sound or line, the wrong expression, a missing or cropped person. Video models follow concrete, positive descriptions best, so describe the wanted result first, then the "no …" phrases.
4. Simplify what the model struggled with. Fewer people and actions in one shot are more reliable. A second person must be fully in frame and described concretely if they stay.
5. Video models cannot draw a believable app interface. Never ask for legible app UI, text or a specific screen on a phone; keep a phone screen softly lit, angled away or out of focus. App screens come from real screen recordings, which are added separately.
6. The visualPrompt must stand alone for a vertical 9:16 clip: subject, action, setting, framing, camera move, lighting, look ("shot on iPhone, UGC, vertical 9:16"). Describe the presenter only by the presenter description. No on-screen text in the prompt. If the presenter speaks, quote the spoken line exactly as planned.
7. Return one entry per flagged shot, with its index, and a one-sentence "why" saying what you changed.`;

export const FixReplySchema = z.object({
    shots: z.array(
        z.object({
            index: z.number().int(),
            visualPrompt: z.string(),
            action: z.string(),
            delivery: z.string().describe('How the presenter looks and sounds in this shot. Never empty.'),
            why: z.string().describe('One sentence: what changed and which QA finding it fixes'),
        }),
    ),
});
export type FixReply = z.infer<typeof FixReplySchema>;

type Rewritten = Pick<PlannedShot, 'visualPrompt' | 'action' | 'delivery'>;

export interface ShotChange {
    shot: number;
    why: string;
    evidence: string[];
    before: Rewritten;
    after: Rewritten;
}

export interface FixRecord {
    at: string;
    mode: 'draft' | 'final';
    qaCreatedAt: string;
    shots: number[];
    model: string;
    backup: string;
}

export interface FixResult {
    videoId: string;
    mode: 'draft' | 'final';
    changes: ShotChange[];
    /** Estimated cost of re-rendering only the changed shots in this mode. Unchanged shots reuse their clips. */
    estimatedUsd: number;
    /** What this fix call cost (the Claude rewrite). */
    spentUsd: number;
    backup: string | null;
    note: string;
}

export interface FixOptions {
    only?: string;
    mode?: 'draft' | 'final';
    /** Shots to rewrite instead of QA's "regenerate" list. */
    shots?: number[];
    /** Rewrite again even though the shot list was already fixed after this QA ran. */
    force?: boolean;
}

/** Shot list that stores its fix history next to the plan. */
export type FixedShotList = StoredShotList & { fixes?: FixRecord[] };

/** Everything QA said about one shot: its regenerate reasons and fix hint, plus failing or warning checks that name it. */
export function shotEvidence(report: QaReport, shot: number): string[] {
    const regen = report.regenerate.find((g) => g.shot === shot);
    // Several checks can share one piece of vision evidence (plan-fidelity and mood); list it once under both ids.
    const byDetail = new Map<string, string[]>();
    for (const c of report.checks) {
        if ((c.verdict !== 'fail' && c.verdict !== 'warn') || !c.shots?.includes(shot)) continue;
        // Vision checks join per-shot evidence as "shot N (verdict): … | shot M …"; keep only this shot's part.
        const parts = c.detail.split(' | ').filter((p) => new RegExp(`\\bshot ${shot}\\b`).test(p));
        const detail = (parts.length ? parts.join(' ') : c.detail).slice(0, 600);
        byDetail.set(detail, [...(byDetail.get(detail) ?? []), `${c.id} (${c.verdict})`]);
    }
    return [...(regen?.fixHint ? [`QA fix hint: ${regen.fixHint}`] : []), ...[...byDetail].map(([detail, ids]) => `${ids.join(', ')}: ${detail}`)];
}

/**
 * Applies Claude's rewrites to the flagged shots only. Unflagged shots are the same objects, so they serialize
 * byte-for-byte as before. Throws if a flagged shot is missing from the reply.
 */
export function applyFixes(list: ShotList, flagged: number[], reply: FixReply): { list: ShotList; changed: { index: number; why: string }[] } {
    const byIndex = new Map(reply.shots.map((s) => [s.index, s]));
    const missing = flagged.filter((i) => !byIndex.has(i));
    if (missing.length) throw new Error(`Claude's rewrite is missing shot(s) ${missing.join(', ')}`);
    const shots = list.shots.map((s) => {
        const r = flagged.includes(s.index) ? byIndex.get(s.index) : undefined;
        return r ? { ...s, visualPrompt: r.visualPrompt.trim(), action: r.action.trim(), delivery: r.delivery.trim() } : s;
    });
    // A rewritten prompt may quote a line; make sure the (unchanged) duration still fits it.
    const fitted = fitLines(shots.filter((s) => flagged.includes(s.index)));
    const fittedBy = new Map(fitted.shots.map((s) => [s.index, s]));
    return {
        list: { ...list, shots: shots.map((s) => fittedBy.get(s.index) ?? s) },
        changed: flagged.map((index) => ({ index, why: byIndex.get(index)?.why ?? '' })),
    };
}

export function buildFixPrompt(list: ShotList, flagged: { shot: number; evidence: string[] }[], breakdown: StoredBreakdown['breakdown'] | null, appWideFails: string[]): string {
    const original = (s: PlannedShot) => breakdown?.shots.find((o) => o.index === s.sourceShotIndex);
    return [
        `The full shot list (JSON):\n${JSON.stringify({ presenter: list.presenter, textStyle: list.textStyle, shots: list.shots }, null, 2)}`,
        '',
        'Shots to rewrite, with what QA saw in the rendered draft:',
        ...flagged.map(({ shot, evidence }) => {
            const s = list.shots.find((x) => x.index === shot);
            const o = s ? original(s) : undefined;
            return [`\nShot ${shot}:`, ...evidence.map((e) => `- ${e}`), ...(o ? [`- The original video's matching shot: ${o.framing}, ${o.cameraAngle}, ${o.cameraMovement}; ${o.action}`] : [])].join('\n');
        }),
        ...(appWideFails.length ? ['', `Video-wide QA fails (for context; don't try to fix these in a prompt):\n${appWideFails.map((f) => `- ${f}`).join('\n')}`] : []),
        '',
        `Rewrite shot(s) ${flagged.map((f) => f.shot).join(', ')} now.`,
    ].join('\n');
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

/** Rewrites the QA-flagged shots of each selected video's shot list. Writes shotlist.json, script.md and fix-<mode>.json. */
export async function fixStage(ctx: RunContext, opts: FixOptions = {}): Promise<FixResult[]> {
    if (!hasSecret('OPENROUTER_API_KEY')) throw new Error('fix needs OPENROUTER_API_KEY (Claude rewrites the shots)');
    const mode = opts.mode ?? 'draft';
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const results: FixResult[] = [];
    for (const ranked of selected) {
        if (opts.only && ranked.video.id !== opts.only) continue;
        const rel = `videos/${safeId(ranked.video.id)}`;
        const report = await readJsonIfExists<QaReport>(ctx, `${rel}/qa/${mode}/qa.json`);
        if (!report) throw new Error(`No QA report at ${rel}/qa/${mode}/qa.json. Run: wvr qa -r ${ctx.runId} --mode ${mode}`);
        const stored = await readJson<FixedShotList>(ctx, `${rel}/shotlist.json`);
        const base = { videoId: ranked.video.id, mode, changes: [], estimatedUsd: 0, spentUsd: 0, backup: null };

        const lastFix = stored.fixes?.at(-1);
        if (!opts.force && lastFix && lastFix.qaCreatedAt === report.createdAt) {
            results.push({ ...base, note: `Already fixed shot(s) ${lastFix.shots.join(', ')} from this QA (${lastFix.at}). Render and run QA again first, or pass --force.` });
            continue;
        }
        const known = new Set(stored.shotList.shots.map((s) => s.index));
        const flagged = [...new Set(opts.shots ?? report.regenerate.map((g) => g.shot))].filter((i) => known.has(i)).sort((a, b) => a - b);
        if (!flagged.length) {
            results.push({ ...base, note: `QA (${report.outcome}) flagged no shots to re-make.` });
            continue;
        }

        const evidence = flagged.map((shot) => ({ shot, evidence: shotEvidence(report, shot) }));
        const appWide = report.checks.filter((c) => c.verdict === 'fail' && !c.shots?.length).map((c) => `${c.id}: ${c.detail.slice(0, 300)}`);
        const breakdown = (await readJsonIfExists<StoredBreakdown>(ctx, `${rel}/breakdown.json`))?.breakdown ?? null;
        const before = sumCosts(await readCosts(ctx));
        ctx.log.info(`Rewriting shot(s) ${flagged.join(', ')} of ${ranked.video.id} from QA (${mode})`);
        const res = await claudeStructured(ctx, {
            system: FIX_SYSTEM_PROMPT,
            content: [{ type: 'text', text: buildFixPrompt(stored.shotList, evidence, breakdown, appWide) }],
            schema: FixReplySchema,
            label: `fix ${ranked.video.id} shots ${flagged.join(',')}`,
        });
        const { list, changed } = applyFixes(stored.shotList, flagged, res.data);

        const backupRel = `${rel}/shotlist.before-fix-${stamp()}.json`;
        await copyFile(join(ctx.dir, rel, 'shotlist.json'), join(ctx.dir, backupRel));
        const record: FixRecord = { at: new Date().toISOString(), mode, qaCreatedAt: report.createdAt, shots: flagged, model: res.model, backup: backupRel };
        const next: FixedShotList = { ...stored, shotList: list, fixes: [...(stored.fixes ?? []), record] };
        await writeJson(ctx, `${rel}/shotlist.json`, next);
        await writeText(ctx, `${rel}/script.md`, renderScriptMarkdown(next, ranked));

        // Only the changed shots get a new request (and a new clip); price them like a render would.
        const refs = { presenterImageUrl: ctx.config.render.presenterReference ? '<presenter>' : null, productImageUrls: ctx.config.product.images };
        const estimatedUsd = Number(
            list.shots.filter((s) => flagged.includes(s.index) && !s.screenRecording).reduce((t, s) => t + estimateFromTable(ctx, buildShotRequest(s, list, refs, ctx.config, mode)), 0).toFixed(2),
        );
        const pick = (s: PlannedShot): Rewritten => ({ visualPrompt: s.visualPrompt, action: s.action, delivery: s.delivery ?? '' });
        const changes: ShotChange[] = changed.map(({ index, why }) => ({
            shot: index,
            why,
            evidence: evidence.find((e) => e.shot === index)?.evidence ?? [],
            before: pick(stored.shotList.shots.find((s) => s.index === index) as PlannedShot),
            after: pick(list.shots.find((s) => s.index === index) as PlannedShot),
        }));
        const spentUsd = Number((sumCosts(await readCosts(ctx)) - before).toFixed(4));
        const reused = list.shots.filter((s) => !flagged.includes(s.index)).map((s) => s.index);
        const result: FixResult = {
            ...base, changes, estimatedUsd, spentUsd, backup: backupRel,
            note: `Rewrote shot(s) ${flagged.join(', ')}. A ${mode} re-render would cost about $${estimatedUsd.toFixed(2)}${reused.length ? ` (shot(s) ${reused.join(', ')} reuse their clips)` : ''}. Nothing was rendered.`,
        };
        await writeJson(ctx, `${rel}/fix-${mode}.json`, result);
        ctx.log.info(result.note);
        results.push(result);
    }
    return results;
}

export function renderFixMarkdown(r: FixResult): string {
    if (!r.changes.length) return `${r.videoId}: ${r.note}`;
    const field = (name: string, a: string, b: string) => (a === b ? `- ${name}: unchanged` : `- ${name}:\n  - before: ${a || '(none)'}\n  - after: ${b}`);
    return [
        `# Fixed ${r.videoId} (${r.mode})`,
        ...r.changes.map((c) =>
            [`\n## Shot ${c.shot}`, `Why: ${c.why}`, ...(c.evidence.length ? ['QA saw:', ...c.evidence.map((e) => `- ${e}`)] : []), 'Changes:', field('delivery', c.before.delivery, c.after.delivery), field('action', c.before.action, c.after.action), field('visualPrompt', c.before.visualPrompt, c.after.visualPrompt)].join('\n'),
        ),
        `\n${r.note} Rewrite cost $${r.spentUsd.toFixed(3)}. Previous shot list: ${r.backup}`,
    ].join('\n');
}
