/**
 * Photo slideshows (TikTok 9:16). Files live in runs/<id>/slides/:
 *  plan      -> plan.json, plan.md, preview/ (text on placeholder backgrounds, real screenshots; free) and an estimate
 *  render    -> backgrounds/ (Sume Image Router, Pinterest pins as mood references only), layout.json (text placed on
 *               the real photos), final/slide-NN.png + sheet.png, then QA -> qa/qa.json, qa.md. Spends money.
 *  edit      -> moves or rewrites one text block by hand (layout.json, source "manual") and re-composes; free
 *  qa        -> re-runs QA on the finished slides
 * Backgrounds are cached by request, so editing text or re-rendering never pays for a photo twice.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { claudeStructured } from '../lib/claude.js';
import { mapLimit } from '../lib/concurrency.js';
import { hasSecret } from '../lib/env.js';
import { ffmpeg } from '../lib/ffmpeg.js';
import { downloadFile } from '../lib/http.js';
import type { CheckResult } from '../qa/checks.js';
import { SumeClient } from '../render/sume.js';
import { addCost, readCosts, readJson, readJsonIfExists, type RunContext, sumCosts, writeJson, writeText } from '../run.js';
import { assertGenerated, assertReferenceLive, backgroundPrompt, characterPrompt, type Picked, type Pin, pickReferences, requestHash, searchPins, takesReferences } from '../slides/backgrounds.js';
import { withChrome, type ChromePage } from '../slides/chrome.js';
import { composeSlide, contactSheet, layoutProblems, type SlideBackground, type SlideMetrics, type SlideStyle } from '../slides/compose.js';
import { buildSlidesPrompt, formatBrief, normalizePlan, renderSlidesMarkdown, SLIDES_SYSTEM_PROMPT } from '../slides/plan.js';
import { analyzeSlideshow, downloadSlides, fetchSlideshow, renderSourceMarkdown } from '../slides/source.js';
import { clampBlock, type Slide, type SlideLayout, SlidePlanSchema, type StoredSlidePlan, type TextBlock } from '../slides/schema.js';
import { placeText, reviewSlides, type SlideReview, worst } from '../slides/vision.js';
import { ScrapeCreatorsClient } from '../sources/scrapecreators.js';

/** Claude calls in a render (reference pick, text placement, QA), for the estimate. */
const RENDER_CLAUDE_USD = 0.08;

const nn = (i: number) => String(i).padStart(2, '0');

export interface SlidesPlanResult {
    stored: StoredSlidePlan;
    previewSheet: string;
    previews: string[];
    estimatedUsd: number;
    photos: number;
    notes: string[];
}

export function estimateRenderUsd(ctx: RunContext, plan: StoredSlidePlan['plan']): { usd: number; photos: number } {
    const photos = plan.slides.filter((s) => s.background.source !== 'screenshot').length;
    return { usd: Number((photos * ctx.config.budget.usdPerImage + RENDER_CLAUDE_USD).toFixed(2)), photos };
}

function screenshotPath(ctx: RunContext, slide: Slide): string {
    const s = ctx.config.product.screenshots.find((x) => x.id === slide.background.screenshot);
    if (!s) throw new Error(`Slide ${slide.index}: no screenshot "${slide.background.screenshot}" in product.screenshots`);
    if (!existsSync(s.path)) throw new Error(`Screenshot ${s.id} not found at ${s.path}`);
    return s.path;
}

function styleOf(ctx: RunContext, stored: StoredSlidePlan): SlideStyle {
    // Plans from before textStyle existed keep the outline look.
    const { top, bottom } = ctx.config.slides.safeArea;
    return { textStyle: stored.plan.textStyle ?? 'outline', font: ctx.config.slides.font, fontsDir: resolve(ctx.config.slides.fontsDir), safe: { top, bottom } };
}

/**
 * A light phone-camera finish: a slight resample softness, fine grain and a touch less saturation, saved as JPEG.
 * Image models render too clean; this is what a real photo picks up on its way to TikTok. Keeps the original.
 */
export async function phoneLook(src: string, out: string): Promise<void> {
    await ffmpeg([
        '-i', src,
        '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,scale=810:-2,scale=1080:1920:flags=bicubic,noise=alls=6:allf=t+u,eq=saturation=0.94:contrast=1.02,unsharp=3:3:0.25',
        '-q:v', '4', out,
    ]);
}

/** The colour of an image's top-left corner (its plain background), as #rrggbb. */
export async function cornerColour(path: string): Promise<string> {
    const out = `${path}.corner.rgb`;
    await ffmpeg(['-i', path, '-vf', 'crop=16:16:4:4,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out]);
    const [r = 236, g = 236, b = 236] = await readFile(out);
    await rm(out, { force: true });
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function blocksFor(layout: SlideLayout | null, slide: Slide): TextBlock[] {
    return layout?.[String(slide.index)]?.blocks ?? slide.text;
}

/** Plans a slideshow from a topic. Costs one Claude call; renders a free preview. */
export async function slidesPlanStage(ctx: RunContext, input: { topic: string; note?: string; icp?: string; style?: string; source?: string; character?: boolean }): Promise<SlidesPlanResult> {
    let character = Boolean(input.character);
    if (!hasSecret('OPENROUTER_API_KEY')) throw new Error('slides plan needs OPENROUTER_API_KEY');
    if (!input.topic.trim() && !input.source) throw new Error('slides plan needs a topic or a source slideshow (--from)');
    // A remake: read the source slideshow's format first and plan in that format.
    let format: string | undefined;
    let source: StoredSlidePlan['source'];
    if (input.source) {
        if (!hasSecret('SCRAPECREATORS_API_KEY')) throw new Error('slides plan --from needs SCRAPECREATORS_API_KEY');
        const sc = new ScrapeCreatorsClient();
        const s = await fetchSlideshow(sc, input.source);
        await addCost(ctx, { service: 'scrapecreators', item: `slides source: ${sc.credits} credits`, usd: 0, estimated: true });
        const files = await downloadSlides(s, join(ctx.dir, 'slides', 'source'));
        const { format: f } = await analyzeSlideshow(ctx, s, files);
        // A cartoon source becomes a mascot post when we have a mascot.
        if (f.mode === 'character' && ctx.config.slides.mascot) character = true;
        await writeJson(ctx, 'slides/source.json', { source: { ...s, images: s.images.length }, format: f });
        await writeText(ctx, 'slides/source.md', renderSourceMarkdown(s, f));
        format = formatBrief(s, f, { character });
        source = { url: s.url, handle: s.handle, views: s.views, saves: s.saves, mode: f.mode, hookPattern: f.hookPattern };
        ctx.log.info(`Source @${s.handle}: ${f.mode}, "${f.hookPattern}", ${f.slides.length} slides`);
    }
    const topic = input.topic.trim() || `The same subject as the source slideshow, made for tenk's audience`;
    ctx.log.info(`Planning a slideshow: ${topic}`);
    const res = await claudeStructured(ctx, {
        system: SLIDES_SYSTEM_PROMPT,
        content: [{ type: 'text', text: buildSlidesPrompt(ctx.config.product, { ...input, topic, format, character }, ctx.config) }],
        schema: SlidePlanSchema,
        label: 'slides plan',
    });
    const { plan, notes } = normalizePlan(res.data, ctx.config);
    for (const n of notes) ctx.log.warn(n);
    const stored: StoredSlidePlan = { createdAt: new Date().toISOString(), model: res.model, topic, note: input.note ?? '', icp: input.icp ?? '', style: input.style ?? '', ...(source ? { source } : {}), plan };
    await writeJson(ctx, 'slides/plan.json', stored);
    await writeText(ctx, 'slides/plan.md', renderSlidesMarkdown(plan, topic));
    const { previews, sheet } = await composeAll(ctx, stored, 'preview', null);
    const { usd, photos } = estimateRenderUsd(ctx, plan);
    ctx.log.info(`Planned ${plan.slides.length} slides (${photos} photos). Rendering would cost about $${usd.toFixed(2)}.`);
    return { stored, previewSheet: sheet, previews, estimatedUsd: usd, photos, notes };
}

/** Composes every slide (preview: placeholder photos; final: the generated photos) plus a contact sheet. */
async function composeAll(ctx: RunContext, stored: StoredSlidePlan, stage: 'preview' | 'final', backgrounds: BackgroundManifest | null, page?: ChromePage): Promise<{ previews: string[]; sheet: string; metrics: Map<number, SlideMetrics> }> {
    const dir = join(ctx.dir, 'slides', stage);
    await mkdir(dir, { recursive: true });
    const layout = stage === 'final' ? await readJsonIfExists<SlideLayout>(ctx, 'slides/layout.json') : null;
    const run = async (p: ChromePage) => {
        const pngs: string[] = [];
        const metrics = new Map<number, SlideMetrics>();
        for (const slide of stored.plan.slides) {
            const png = join(dir, `slide-${nn(slide.index)}.png`);
            metrics.set(slide.index, await composeSlide(p, backgroundOf(ctx, slide, backgrounds), blocksFor(layout, slide), png, styleOf(ctx, stored)));
            pngs.push(png);
        }
        const sheet = join(dir, 'sheet.png');
        await contactSheet(p, pngs, sheet);
        return { previews: pngs, sheet, metrics };
    };
    return page ? run(page) : withChrome(ctx.config.slides.chromePath, run);
}

function backgroundOf(ctx: RunContext, slide: Slide, backgrounds: BackgroundManifest | null): SlideBackground {
    if (slide.background.source === 'screenshot') return { kind: 'screenshot', path: screenshotPath(ctx, slide) };
    const got = backgrounds?.[String(slide.index)];
    if (slide.background.source === 'character-app') return { kind: 'character-app', path: got && existsSync(got.file) ? got.file : null, screenshot: screenshotPath(ctx, slide), fill: got?.fill };
    if (got && existsSync(got.file)) return { kind: 'photo', path: got.file };
    // Mascot slides are drawn on a light background, so their preview is light too (dark text stays readable).
    const mascot = slide.background.source === 'character';
    return { kind: 'placeholder', label: `${mascot ? 'Mascot' : `Photo (${slide.background.source})`}: ${slide.background.prompt}`.slice(0, 220), light: mascot };
}

interface BackgroundEntry {
    file: string;
    /** Hash of what decides the photo (prompt, look, model): same key -> reuse, never pay twice. */
    key: string;
    url: string;
    prompt?: string;
    /** For mascot-presents-the-app slides: the drawing's background colour, to fill the gap when the mascot moves left. */
    fill?: string;
    refs: { pin: string; url: string; query: string }[];
    usd: number;
    at: string;
}
type BackgroundManifest = Record<string, BackgroundEntry>;

export interface SlidesRenderResult {
    slides: string[];
    sheet: string;
    spentUsd: number;
    outcome: SlidesQaReport['outcome'];
    qa: SlidesQaReport;
    generated: number;
    reused: number;
}

/** Makes the photos, places the text on them, composes the final slides and runs QA. Spends money. */
export async function slidesRenderStage(ctx: RunContext): Promise<SlidesRenderResult> {
    if (!hasSecret('SUME_API_KEY')) throw new Error('slides render needs SUME_API_KEY');
    const stored = await readJson<StoredSlidePlan>(ctx, 'slides/plan.json');
    const { plan } = stored;
    const cfg = ctx.config.slides;
    const before = sumCosts(await readCosts(ctx));
    const manifest = (await readJsonIfExists<BackgroundManifest>(ctx, 'slides/backgrounds.json')) ?? {};
    const isMascot = (s: Slide) => s.background.source === 'character' || s.background.source === 'character-app';
    const keyOf = (s: Slide) =>
        isMascot(s)
            ? requestHash({ m: cfg.imageModel, b: s.background, mascot: cfg.mascot, ...(s.background.source === 'character-app' ? { centred: 4 } : {}) })
            : requestHash({ m: cfg.imageModel, b: s.background, look: plan.look, phone: cfg.phoneLook });
    const todo = plan.slides.filter((s) => s.background.source !== 'screenshot' && !(manifest[String(s.index)]?.key === keyOf(s) && existsSync(manifest[String(s.index)]?.file ?? '')));
    const reused = plan.slides.filter((s) => s.background.source !== 'screenshot').length - todo.length;

    // Budget: refuse the whole set up front rather than end with half the photos.
    const cost = todo.length * ctx.config.budget.usdPerImage;
    const spentOnSet = sumCosts(await readCosts(ctx), (c) => c.service === 'sume');
    if (spentOnSet + cost > cfg.maxUsdPerSet) throw new Error(`Rendering would bring this slideshow's photos to $${(spentOnSet + cost).toFixed(2)}, over slides.maxUsdPerSet ($${cfg.maxUsdPerSet})`);
    if (before + cost > ctx.config.budget.maxUsdPerRun) throw new Error(`Rendering would bring this run to $${(before + cost).toFixed(2)}, over budget.maxUsdPerRun ($${ctx.config.budget.maxUsdPerRun})`);

    // Mood references from Pinterest (search once per query), picked by Claude from thumbnails.
    let refs = new Map<number, Picked>();
    const wanted = todo.filter((s) => s.background.source === 'pinterest-ref');
    if (wanted.length) {
        if (hasSecret('SCRAPECREATORS_API_KEY')) {
            const sc = new ScrapeCreatorsClient();
            const pins: Pin[] = [];
            for (const q of [...new Set(wanted.map((s) => s.background.pinterestQuery.trim()))]) {
                try {
                    pins.push(...(await searchPins(sc, q, cfg.pinsPerQuery)).map((p) => ({ ...p, id: `q${pins.length + 1}${p.id}` })));
                } catch (error) {
                    ctx.log.warn(`Pinterest search "${q}" failed; those slides use the prompt alone`, { error: String(error) });
                }
            }
            await addCost(ctx, { service: 'scrapecreators', item: `slides pinterest: ${sc.credits} credits`, usd: 0, estimated: true });
            refs = await pickReferences(ctx, { ...plan, slides: wanted }, pins);
        } else ctx.log.warn('No SCRAPECREATORS_API_KEY: Pinterest-reference slides use the prompt alone');
    }

    const mascot = cfg.mascot;
    if (todo.some(isMascot)) {
        if (!mascot) throw new Error('This plan has character slides but the config has no slides.mascot');
        await assertReferenceLive(mascot.referenceUrl);
    }
    const sume = new SumeClient();
    await mkdir(join(ctx.dir, 'slides', 'backgrounds'), { recursive: true });
    await mapLimit(todo, ctx.config.render.concurrency, async (slide) => {
        const isCharacter = isMascot(slide) && mascot;
        const picked = refs.get(slide.index);
        const chosen = isCharacter ? [] : (picked?.pins ?? []);
        // Text-only models can't take the pins; they get Claude's description of them instead.
        const withImages = chosen.length > 0 && takesReferences(cfg.imageModel);
        const prompt = isCharacter ? characterPrompt(slide, mascot) : backgroundPrompt(plan, slide, { withImages, borrow: picked?.borrow });
        const references = isCharacter ? [mascot.referenceUrl] : withImages ? chosen.map((p) => p.ref) : [];
        const key = keyOf(slide);
        const { url } = await sume.image(
            { model: cfg.imageModel, prompt, aspect_ratio: '9:16', references },
            `${ctx.runId}-slide-${slide.index}-${key}`,
            { pollMs: ctx.config.render.pollIntervalMs, timeoutMs: ctx.config.render.timeoutMs },
        );
        assertGenerated(url);
        await addCost(ctx, { service: 'sume', item: `slide ${slide.index} background ${cfg.imageModel}`, usd: ctx.config.budget.usdPerImage, estimated: true });
        const raw = join(ctx.dir, 'slides', 'backgrounds', `slide-${nn(slide.index)}.raw.png`);
        await downloadFile(url, raw);
        const file = join(ctx.dir, 'slides', 'backgrounds', `slide-${nn(slide.index)}.jpg`);
        // The phone-camera finish is for photos; illustrations stay clean.
        if (cfg.phoneLook && !isCharacter) await phoneLook(raw, file);
        else await ffmpeg(['-i', raw, '-q:v', '3', file]);
        const fill = slide.background.source === 'character-app' ? await cornerColour(file) : undefined;
        manifest[String(slide.index)] = { file, key, url, prompt, ...(fill ? { fill } : {}), refs: chosen.map((p) => ({ pin: p.id, url: p.ref, query: p.query })), usd: ctx.config.budget.usdPerImage, at: new Date().toISOString() };
        await writeJson(ctx, 'slides/backgrounds.json', manifest);
        ctx.log.info(`Slide ${slide.index}: background ready${chosen.length ? ` (mood from ${chosen.length} pin(s))` : ''}`);
    });

    // Place text on the photos that are new (hand-placed slides keep their layout).
    const layout = (await readJsonIfExists<SlideLayout>(ctx, 'slides/layout.json')) ?? {};
    // App slides keep their planned layout: the placer would only see the mascot drawing, not the iPhone laid over it.
    const toPlace = plan.slides.filter((s) => s.background.source !== 'screenshot' && s.background.source !== 'character-app' && layout[String(s.index)]?.source !== 'manual' && (todo.includes(s) || !layout[String(s.index)]));
    const placed = await placeText(ctx, plan, toPlace.map((s) => ({ index: s.index, png: (manifest[String(s.index)] as BackgroundEntry).file })));
    for (const s of plan.slides) {
        if (layout[String(s.index)]?.source === 'manual') continue;
        const auto = placed.get(s.index);
        if (auto) layout[String(s.index)] = { source: 'auto', blocks: auto };
        else layout[String(s.index)] ??= { source: 'plan', blocks: s.text };
    }
    await writeJson(ctx, 'slides/layout.json', layout);

    const { report, slides, sheet } = await withChrome(cfg.chromePath, async (page) => {
        const out = await composeAll(ctx, stored, 'final', manifest, page);
        return { slides: out.previews, sheet: out.sheet, report: await runSlidesQa(ctx, stored, out.previews, out.metrics) };
    });
    const spentUsd = Number((sumCosts(await readCosts(ctx)) - before).toFixed(3));
    ctx.log.info(`Rendered ${slides.length} slides (${todo.length} new photos, ${reused} reused) for $${spentUsd.toFixed(2)}. QA ${report.outcome}.`);
    return { slides, sheet, spentUsd, outcome: report.outcome, qa: report, generated: todo.length, reused };
}

export interface SlidesEditInput {
    slide: number;
    block?: number;
    text?: string;
    x?: number;
    y?: number;
    width?: number;
    size?: number;
    align?: TextBlock['align'];
    anchor?: TextBlock['anchor'];
}

/** Changes one text block by hand and re-composes. Free: no photo or model call. */
export async function slidesEditStage(ctx: RunContext, edit: SlidesEditInput): Promise<{ png: string; sheet: string; block: TextBlock; problems: string[] }> {
    const stored = await readJson<StoredSlidePlan>(ctx, 'slides/plan.json');
    const slide = stored.plan.slides.find((s) => s.index === edit.slide);
    if (!slide) throw new Error(`No slide ${edit.slide} (the plan has ${stored.plan.slides.length})`);
    const layout = (await readJsonIfExists<SlideLayout>(ctx, 'slides/layout.json')) ?? {};
    const blocks = [...(layout[String(slide.index)]?.blocks ?? slide.text)];
    const bi = (edit.block ?? 1) - 1;
    const current = blocks[bi];
    if (!current) throw new Error(`Slide ${slide.index} has ${blocks.length} text block(s)`);
    const { slide: _s, block: _b, ...changes } = edit;
    const next = clampBlock({ ...current, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) });
    blocks[bi] = next;
    layout[String(slide.index)] = { source: 'manual', blocks };
    await writeJson(ctx, 'slides/layout.json', layout);
    const manifest = await readJsonIfExists<BackgroundManifest>(ctx, 'slides/backgrounds.json');
    const stage = existsSync(join(ctx.dir, 'slides', 'final')) ? 'final' : 'preview';
    // Previews ignore layout.json, so an edit before rendering goes into the plan itself.
    if (stage === 'preview') {
        slide.text = blocks;
        await writeJson(ctx, 'slides/plan.json', stored);
        await writeText(ctx, 'slides/plan.md', renderSlidesMarkdown(stored.plan, stored.topic));
    }
    const out = await composeAll(ctx, stored, stage, stage === 'final' ? manifest : null);
    const png = out.previews[stored.plan.slides.indexOf(slide)] as string;
    return { png, sheet: out.sheet, block: next, problems: layoutProblems(out.metrics.get(slide.index) as SlideMetrics, ctx.config.slides.safeArea) };
}

export interface SlidesQaReport {
    outcome: 'pass' | 'fail' | 'blocked';
    checks: CheckResult[];
    /** Slides whose photo should be made again, with why. */
    regenerate: { slide: number; reasons: string[]; fixHint: string }[];
    summary: string;
    model: string | null;
    createdAt: string;
}

/** Combines the deterministic layout checks with the vision review into pass / fail. */
export function decideSlides(problems: Map<number, string[]>, review: SlideReview | null): Pick<SlidesQaReport, 'outcome' | 'checks' | 'regenerate'> {
    const checks: CheckResult[] = [];
    const bad = [...problems.entries()].filter(([, p]) => p.length);
    checks.push({ id: 'layout', criterion: 'text', verdict: bad.length ? 'fail' : 'pass', detail: bad.length ? bad.map(([i, p]) => `slide ${i}: ${p.join('; ')}`).join(' | ') : 'every block fits, inside the safe area', shots: bad.map(([i]) => i) });
    const regen = new Map<number, { reasons: string[]; fixHint: string }>();
    if (review) {
        const per = (key: 'readable' | 'textPlacement' | 'followsPlan' | 'looksReal' | 'organic', id: string, criterion: string) => {
            const off = review.slides.filter((s) => s[key] !== 'pass');
            checks.push({ id, criterion, verdict: worst(review.slides.map((s) => s[key])), detail: off.length ? off.map((s) => `slide ${s.index} (${s[key]}): ${s.evidence}`).join(' | ') : 'every slide passes', shots: off.map((s) => s.index) });
        };
        per('readable', 'readable', 'text');
        per('textPlacement', 'text-placement', 'text');
        per('followsPlan', 'plan-fidelity', 'plan');
        per('looksReal', 'photo-realism', 'artifacts');
        per('organic', 'reads-organic', 'format');
        const typos = review.slides.filter((s) => s.typos.length);
        checks.push({ id: 'typos', criterion: 'text', verdict: typos.length ? 'fail' : 'pass', detail: typos.length ? typos.map((s) => `slide ${s.index}: ${s.typos.join(', ')}`).join(' | ') : 'none', shots: typos.map((s) => s.index) });
        const art = review.slides.filter((s) => s.artifactSeverity !== 'none' && s.artifacts.length);
        checks.push({ id: 'ai-artifacts', criterion: 'artifacts', verdict: art.some((s) => s.artifactSeverity === 'serious') ? 'fail' : art.length ? 'warn' : 'pass', detail: art.length ? art.map((s) => `slide ${s.index} (${s.artifactSeverity}): ${s.artifacts.join(', ')}`).join(' | ') : 'none seen', shots: art.map((s) => s.index) });
        checks.push({ id: 'set-flow', criterion: 'format', verdict: review.setFlow.verdict, detail: review.setFlow.evidence });
        for (const s of review.slides) if (s.regenerate) regen.set(s.index, { reasons: ['vision review'], fixHint: s.fixHint });
    }
    for (const c of checks) if (c.verdict === 'fail') for (const i of c.shots ?? []) {
        const r = regen.get(i) ?? { reasons: [], fixHint: review?.slides.find((s) => s.index === i)?.fixHint ?? '' };
        if (!r.reasons.includes(c.id)) r.reasons.push(c.id);
        regen.set(i, r);
    }
    return { outcome: checks.some((c) => c.verdict === 'fail') ? 'fail' : 'pass', checks, regenerate: [...regen.entries()].sort(([a], [b]) => a - b).map(([slide, r]) => ({ slide, ...r })) };
}

async function runSlidesQa(ctx: RunContext, stored: StoredSlidePlan, pngs: string[], metrics: Map<number, SlideMetrics>): Promise<SlidesQaReport> {
    const problems = new Map([...metrics.entries()].map(([i, m]) => [i, layoutProblems(m, ctx.config.slides.safeArea)]));
    let review: SlideReview | null = null;
    let model: string | null = null;
    if (hasSecret('OPENROUTER_API_KEY')) {
        const r = await reviewSlides(ctx, stored.plan, stored.plan.slides.map((s, i) => ({ index: s.index, png: pngs[i] as string })));
        review = r.review;
        model = r.model;
    }
    const report: SlidesQaReport = { ...decideSlides(problems, review), summary: review?.summary ?? 'Layout checks only (no OPENROUTER_API_KEY).', model, createdAt: new Date().toISOString() };
    await writeJson(ctx, 'slides/qa/qa.json', report);
    await writeText(ctx, 'slides/qa/qa.md', renderSlidesQaMarkdown(report));
    return report;
}

/** Re-runs QA on the finished slides (re-composes them first, so hand edits are graded). */
export async function slidesQaStage(ctx: RunContext): Promise<SlidesQaReport> {
    const stored = await readJson<StoredSlidePlan>(ctx, 'slides/plan.json');
    const manifest = await readJsonIfExists<BackgroundManifest>(ctx, 'slides/backgrounds.json');
    if (!manifest) throw new Error('Nothing rendered yet: run slides render first');
    return withChrome(ctx.config.slides.chromePath, async (page) => {
        const out = await composeAll(ctx, stored, 'final', manifest, page);
        return runSlidesQa(ctx, stored, out.previews, out.metrics);
    });
}

const ICON: Record<string, string> = { pass: '✅', warn: '⚠️', fail: '❌', skip: '➖' };

export function renderSlidesQaMarkdown(r: SlidesQaReport): string {
    const head = r.outcome === 'pass' ? '✅ QA passed' : r.outcome === 'fail' ? '❌ QA failed' : '⛔ QA blocked';
    return `# ${head}: slideshow

${r.summary}

| | Criterion | Check | Detail |
|---|---|---|---|
${r.checks.map((c) => `| ${ICON[c.verdict]} | ${c.criterion} | ${c.id} | ${c.detail.replace(/\|/g, '/').replace(/\n/g, ' ')} |`).join('\n')}

## Slides to fix
${r.regenerate.length ? r.regenerate.map((g) => `- **Slide ${g.slide}**: ${g.reasons.join(', ')}${g.fixHint ? `. Fix: ${g.fixHint}` : ''}`).join('\n') : 'None.'}

Vision model: ${r.model ?? 'not run'}.
`;
}
