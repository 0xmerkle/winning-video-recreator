/**
 * Slideshows: unit tests for each piece, plus plan -> render -> edit end to end against fake OpenRouter, Scrape
 * Creators and Sume (global fetch stubbed; Chrome is real, so those tests skip where Chrome isn't installed).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { imageUrls, SumeClient } from '../src/render/sume.js';
import { createRun, readCosts, readJson } from '../src/run.js';
import { assertGenerated, backgroundPrompt, characterPrompt, pinsFromSearch, takesReferences } from '../src/slides/backgrounds.js';
import { withChrome } from '../src/slides/chrome.js';
import { composeSlide, fontFaces, layoutProblems, type SlideMetrics, slideHtml } from '../src/slides/compose.js';
import { buildSlidesPrompt, characterBrief, formatBrief, iphoneWording, normalizePlan, unifyNumbering } from '../src/slides/plan.js';
import { type SlideFormat, slideshowFromScrape } from '../src/slides/source.js';
import type { SlideLayout, SlidePlan, TextBlock } from '../src/slides/schema.js';
import { decideSlides, slidesEditStage, slidesPlanStage, slidesRenderStage } from '../src/stages/slides.js';
import type { SlideReview } from '../src/slides/vision.js';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const hasChrome = existsSync(CHROME);
const realFetch = globalThis.fetch;
const SAFE = { top: 0.09, bottom: 0.2, left: 0.06, right: 0.14 };

let dir = '';
let photoPng = '';
let screenshotPng = '';
let thumbJpg = '';

beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wvr-slides-'));
    photoPng = join(dir, 'photo.png');
    screenshotPng = join(dir, 'screen.png');
    thumbJpg = join(dir, 'thumb.jpg');
    const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
    ff('-f', 'lavfi', '-i', 'color=c=0x446688:s=1080x1920', '-frames:v', '1', photoPng);
    ff('-f', 'lavfi', '-i', 'color=c=white:s=1080x2346', '-frames:v', '1', screenshotPng);
    ff('-f', 'lavfi', '-i', 'color=c=gray:s=236x419', '-frames:v', '1', thumbJpg);
});

afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of ['OPENROUTER_API_KEY', 'SUME_API_KEY', 'SCRAPECREATORS_API_KEY', 'SUME_BASE_URL']) delete process.env[k];
});

const block = (over: Partial<TextBlock> = {}): TextBlock => ({ text: 'Three things I wish I knew before my first gym day', x: 0.08, y: 0.25, width: 0.76, anchor: 'top', align: 'center', size: 0.085, maxLines: 4, ...over });

const plan: SlidePlan = {
    title: 'First gym day', angle: 'beginners feel lost', hookPattern: 'things I wish I knew', look: 'a normal commercial gym under overhead fluorescents', mode: 'photo', textStyle: 'outline',
    slides: [
        { index: 1, role: 'hook', purpose: 'hook', background: { source: 'pinterest-ref', prompt: 'empty bright gym at sunrise', pinterestQuery: 'gym morning light', screenshot: '', textSpace: 'top' }, text: [block()] },
        { index: 2, role: 'body', purpose: 'tip', background: { source: 'generate', prompt: 'a water bottle on a bench', pinterestQuery: '', screenshot: '', textSpace: 'top' }, text: [block({ text: 'You only need 3 exercises to start.', size: 0.06, maxLines: 5 })] },
        { index: 3, role: 'close', purpose: 'show the app', background: { source: 'screenshot', prompt: '', pinterestQuery: '', screenshot: 'log-sets', textSpace: 'top' }, text: [block({ text: 'Log it in two taps with tenk', y: 0.1, size: 0.06, maxLines: 3 })] },
    ],
    caption: 'save this for day one', hashtags: ['#gymtok'], complianceNotes: ['Add the AI-generated label'],
};

const MASCOT = { description: 'a small round fern-green creature with an apricot headband', style: 'cute 3D cartoon mascot', referenceUrl: 'https://media.sume.test/mascot.png', referencePath: 'assets/tenk/mascot/mascot.png' };

function config(over: Record<string, unknown> = {}) {
    return parseConfig({
        name: 'slides-test', kind: 'slides',
        product: { name: 'tenk', type: 'app', description: 'workout tracker', keyBenefits: ['log a set in two taps'], cta: 'tenk, link in bio', screenshots: [{ id: 'log-sets', path: screenshotPng, description: 'logging sets' }] },
        budget: { usdPerImage: 0.04 },
        slides: { chromePath: CHROME },
        render: { provider: 'sume', pollIntervalMs: 1000 },
        ...over,
    });
}

describe('slides pieces', () => {
    it('takes portrait image pins only, never ads, up to the limit', () => {
        const img = (w: number, h: number) => ({ '236x': { url: 'https://i.pinimg.com/236x/a.jpg', width: w, height: h }, '736x': { url: 'https://i.pinimg.com/736x/a.jpg' } });
        const pins = pinsFromSearch({ pins: [{ id: 'x', title: { text: 'board' } }, { id: '1', images: img(236, 419), auto_alt_text: 'gym' }, { id: '2', images: img(236, 150) }, { id: '3', images: img(236, 400), is_promoted: true }, { id: '4', images: img(236, 400) }, { id: '5', images: img(236, 400) }] }, 'q', 2);
        expect(pins.map((p) => p.alt)).toEqual(['gym', '']);
        expect(pins[0]).toMatchObject({ query: 'q', thumb: 'https://i.pinimg.com/236x/a.jpg', ref: 'https://i.pinimg.com/736x/a.jpg' });
    });

    it('asks for a new photo with no text, and refuses a Pinterest image as the result', () => {
        const p = backgroundPrompt(plan, plan.slides[0]!, { withImages: true, borrow: 'chest-height phone angle, fluorescent light' });
        expect(p).toContain('different people, a different place');
        expect(p).toContain('Feel to borrow: chest-height phone angle');
        expect(p).toContain('candid, unedited photo taken on an iPhone');
        expect(p).toContain('no bokeh');
        expect(p).toContain('No text, letters');
        expect(p).toContain('top third');
        expect(backgroundPrompt(plan, plan.slides[1]!, { withImages: false })).not.toContain('reference images');
        expect(takesReferences('nano-banana-2.1')).toBe(true);
        expect(takesReferences('higgsfield-soul')).toBe(false);
        expect(() => assertGenerated('https://i.pinimg.com/736x/a.jpg')).toThrow(/Pinterest/);
        expect(() => assertGenerated('https://media.sume.com/img/0.png')).not.toThrow();
    });

    it('keeps text inside the frame and drops unknown screenshots', () => {
        const wild: SlidePlan = { ...plan, slides: [...plan.slides, { ...plan.slides[2]!, index: 9, background: { ...plan.slides[2]!.background, screenshot: 'nope' }, text: [block({ x: 0.9, width: 1.4, size: 0.5, maxLines: 40 })] }] };
        const { plan: out, notes } = normalizePlan(wild, config());
        expect(out.slides.map((s) => s.index)).toEqual([1, 2, 3, 4]);
        expect(out.slides[3]?.background.source).toBe('generate');
        expect(out.slides[3]?.text[0]).toMatchObject({ width: 1, x: 0, size: 0.12, maxLines: 8 });
        expect(notes[0]).toContain('unknown screenshot "nope"');
        expect(out.slides[3]?.role).toBe('close');
        // "Log it in two taps with tenk" is a subtle mention, not an ad; a second app slide is not allowed.
        expect(notes.some((n) => n.startsWith('slide 3 reads like an ad'))).toBe(false);
        expect(normalizePlan(plan, config({ slides: { chromePath: CHROME, textStyle: 'box' } })).plan.textStyle).toBe('box');
    });

    it('draws the box look as black text on white boxes, and the outline look with a black stroke, in Poppins', () => {
        const style = { fontsDir: join(dir, 'no-fonts'), font: 'poppins' as const };
        const boxHtml = slideHtml({ kind: 'placeholder', label: 'x' }, [block()], { ...style, textStyle: 'box' });
        // The white boxes sit on a layer under all the text, so a box never covers the line above's descenders.
        expect(boxHtml).toContain('<span class="bgl">Three things');
        expect(boxHtml).toContain('<div class="fg"><span>Three things');
        expect(boxHtml).toContain('.t .bgl{background:#fff;color:transparent}');
        expect(boxHtml).toContain('font-family:"Poppins"');
        const outlineHtml = slideHtml({ kind: 'placeholder', label: 'x' }, [block()], { ...style, textStyle: 'outline' });
        expect(outlineHtml).toContain('-webkit-text-stroke-color:#000');
        expect(outlineHtml).not.toContain('<span>');
        expect(fontFaces(join(dir, 'no-fonts'), 'poppins')).toBe('');
        expect(fontFaces('assets/fonts', 'tiktok-sans')).toContain('font-family:"TikTok Sans";font-weight:300 900');
        expect(fontFaces('assets/fonts', 'poppins')).toContain('Poppins-Bold.ttf');
    });

    it('finds layout problems: safe area, overlaps, text over the screenshot', () => {
        const m: SlideMetrics = {
            blocks: [
                { index: 0, fontPx: 60, lines: 2, overflow: false, x: 80, y: 200, w: 800, h: 140 },
                { index: 1, fontPx: 60, lines: 2, overflow: true, x: 80, y: 300, w: 800, h: 140 },
                { index: 2, fontPx: 60, lines: 1, overflow: false, x: 80, y: 1500, w: 800, h: 80 },
            ],
            phone: { x: 290, y: 557, w: 500, h: 1075 },
        };
        const p = layoutProblems(m, SAFE);
        expect(p).toContain("text 2 doesn't fit its lines even at the smallest size");
        expect(p).toContain("text 3 is outside TikTok's safe area");
        expect(p).toContain('text 3 overlaps the app screenshot');
        expect(p).toContain('texts 1 and 2 overlap');
        expect(p.some((x) => x.startsWith('text 1 '))).toBe(false);
    });

    it('fails QA on a typo and lists that slide; warnings alone pass', () => {
        const r = (over: Partial<SlideReview['slides'][number]>): SlideReview => ({
            slides: [{ index: 1, readable: 'pass', textPlacement: 'pass', typos: [], followsPlan: 'pass', looksReal: 'pass', organic: 'pass', artifacts: [], artifactSeverity: 'none', evidence: '', regenerate: false, fixHint: 'fix it', ...over }],
            setFlow: { verdict: 'pass', evidence: '' }, summary: '',
        });
        const fail = decideSlides(new Map([[1, []]]), r({ typos: ['"excercise"'] }));
        expect(fail.outcome).toBe('fail');
        expect(fail.regenerate).toEqual([{ slide: 1, reasons: ['typos'], fixHint: 'fix it' }]);
        expect(decideSlides(new Map([[1, []]]), r({ readable: 'warn' })).outcome).toBe('pass');
        expect(decideSlides(new Map([[1, []]]), r({ looksReal: 'fail' })).regenerate[0]?.reasons).toContain('photo-realism');
        expect(decideSlides(new Map([[1, []]]), r({ organic: 'fail' })).outcome).toBe('fail');
        expect(decideSlides(new Map([[1, ['text 1 overlaps the app screenshot']]]), null).outcome).toBe('fail');
    });

    it('reads Sume image URLs from either reply shape and never returns an echoed reference', async () => {
        expect(imageUrls({ data: [{ url: 'https://m/0.png', media_type: 'image/png' }] })).toEqual(['https://m/0.png']);
        expect(imageUrls({ result: { artifacts: [{ url: 'https://m/v.mp4', type: 'video' }, { url: 'https://m/1.png', type: 'image' }] } })).toEqual(['https://m/1.png']);
        process.env.SUME_API_KEY = 'k';
        const ref = 'https://i.pinimg.com/736x/a.jpg';
        let polled = 0;
        vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
            if (url.endsWith('/v1/image-router/generate')) {
                const body = JSON.parse(String(init?.body));
                expect(body).toMatchObject({ model: 'nano-banana-2.1', aspect_ratio: '9:16', image_urls: [ref], mode: 'async' });
                expect((init?.headers as Record<string, string>)['Idempotency-Key']).toBe('key-1');
                return new Response(JSON.stringify({ data: { request_id: 'job_1', sume_status: 'queued' } }), { status: 202 });
            }
            if (url.endsWith('/status')) return new Response(JSON.stringify({ data: { sume_status: polled++ ? 'completed' : 'processing' } }));
            // The result echoes the reference; only the new image may come back.
            return new Response(JSON.stringify({ data: { result: { artifacts: [{ url: ref, type: 'image' }, { url: 'https://media.sume.com/img/out.png', type: 'image' }] } } }));
        });
        const out = await new SumeClient({ baseUrl: 'https://sume.test' }).image({ model: 'nano-banana-2.1', prompt: 'p', aspect_ratio: '9:16', references: [ref] }, 'key-1', { pollMs: 1, timeoutMs: 5000 });
        expect(out).toEqual({ url: 'https://media.sume.com/img/out.png', jobId: 'job_1' });
    });

    it.skipIf(!hasChrome)('moves all of a slide\'s text up together when it runs into TikTok\'s caption area', async () => {
        const blocks = [block({ text: '1', y: 0.5, size: 0.045, maxLines: 1 }), block({ text: 'It will feel awkward for a bit. Not knowing where things are is normal, and nobody is watching you.', y: 0.56, size: 0.058, maxLines: 6 })];
        const m = await withChrome(CHROME, (page) => composeSlide(page, { kind: 'photo', path: photoPng }, blocks, join(dir, 'low.png'), { textStyle: 'box', font: 'poppins', fontsDir: 'assets/fonts', safe: { top: 0.09, bottom: 0.2 } }));
        const [num, text] = m.blocks;
        expect(text!.y + text!.h).toBeLessThanOrEqual(0.8 * 1920 + 1);
        expect(text!.y - num!.y).toBeCloseTo((0.56 - 0.5) * 1920, 0);
        expect(layoutProblems(m, SAFE)).toEqual([]);
    });

    it.skipIf(!hasChrome)('renders a 1080x1920 slide and shrinks text to its line limit', async () => {
        const png = join(dir, 'one.png');
        const m = await withChrome(CHROME, (page) => composeSlide(page, { kind: 'photo', path: photoPng }, [block({ text: 'A very long hook that will never fit on two lines at this size no matter what', maxLines: 2 })], png, { textStyle: 'outline', font: 'poppins', fontsDir: 'assets/fonts' }));
        expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', png]).toString().trim()).toBe('1080,1920');
        expect(m.blocks[0]?.lines).toBeLessThanOrEqual(2);
        expect(m.blocks[0]?.fontPx).toBeLessThan(0.085 * 1080);
        expect(m.blocks[0]?.y).toBeCloseTo(0.25 * 1920, 0);
        expect(m.phone).toBeNull();
    });
});

describe('character mode', () => {
    it('briefs the planner on the mascot only in character mode, and needs a mascot', () => {
        const withMascot = config({ slides: { chromePath: CHROME, mascot: MASCOT } });
        const p = buildSlidesPrompt(withMascot.product, { topic: 't', character: true }, withMascot);
        expect(p).toContain(characterBrief(withMascot.slides.mascot!));
        expect(p).toContain('CHARACTER MODE');
        expect(buildSlidesPrompt(withMascot.product, { topic: 't' }, withMascot)).not.toContain('CHARACTER MODE');
        expect(() => buildSlidesPrompt(config().product, { topic: 't', character: true }, config())).toThrow(/slides.mascot/);
    });

    it('turns photo slides into mascot slides in character mode, and back in photo mode', () => {
        const c = config({ slides: { chromePath: CHROME, mascot: MASCOT } });
        const char = normalizePlan({ ...plan, mode: 'character' }, c).plan;
        // A plain screenshot slide becomes the mascot presenting the app.
        expect(char.slides.map((x) => x.background.source)).toEqual(['character', 'character', 'character-app']);
        expect(char.slides[2]?.background.screenshot).toBe('log-sets');
        expect(char.slides[0]?.background.pinterestQuery).toBe('');
        const photo = normalizePlan({ ...plan, slides: [{ ...plan.slides[0]!, background: { ...plan.slides[0]!.background, source: 'character' } }] }, c).plan;
        expect(photo.slides[0]?.background.source).toBe('generate');
    });

    it('asks for the same character as the reference, only the pose changing', () => {
        const p = characterPrompt({ ...plan.slides[0]!, background: { ...plan.slides[0]!.background, source: 'character', prompt: 'curling a tiny dumbbell, proud' } }, { ...MASCOT, background: 'plain light grey' });
        expect(p).toContain('The exact same character as in the reference image: a small round fern-green creature');
        expect(p).toContain('only its pose and expression change');
        expect(p).toContain('curling a tiny dumbbell, proud');
        expect(p).toContain('Background: plain light grey');
        expect(p).toContain('No text, letters');
    });

    it('never names a phone on the mascot-presents-the-app slide (the real one is laid over it)', () => {
        const app = { ...plan.slides[0]!, background: { ...plan.slides[0]!.background, source: 'character-app' as const, prompt: 'The mascot stands on the left facing right, pointing at the iPhone with a proud smile' } };
        const p = characterPrompt(app, { ...MASCOT, background: 'plain light grey' });
        expect(p).toContain('pointing at something beside it with a proud smile');
        expect(p).not.toMatch(/at the iPhone/);
        expect(p).toContain('no phone, screen, tablet or other device');
    });

    it('draws the dark look as bold black text with no box or outline', () => {
        const html = slideHtml({ kind: 'placeholder', label: 'x' }, [block()], { textStyle: 'dark', font: 'poppins', fontsDir: 'f' });
        expect(html).toContain('.t{color:#111;font-weight:700');
        expect(html).not.toContain('-webkit-text-stroke-color');
        expect(html).not.toContain('class="bgl"');
    });
});

describe("Michael's slideshow rules", () => {
    it('lets tenk appear once, subtly: one app slide or one passing mention, never on the hook, never twice', () => {
        const textOnly = (texts: string[]): SlidePlan => ({ ...plan, slides: texts.map((t, i) => ({ ...plan.slides[0]!, index: i + 1, role: i ? 'body' : 'hook', background: { ...plan.slides[0]!.background, source: 'generate' }, text: [block({ text: t })] })) });
        expect(normalizePlan(textOnly(['Hook', 'Tip', 'Last tip']), config()).notes).toContain("tenk doesn't appear: no app slide and no mention");
        expect(normalizePlan(textOnly(['Hook', 'I keep mine in tenk so I don\'t forget', 'Last tip']), config()).notes).toEqual([]);
        const twice = normalizePlan(textOnly(['tenk changed my gym', 'tenk again', 'Last tip']), config()).notes;
        expect(twice).toContain('the hook names tenk');
        expect(twice).toContain('tenk is named on 2 slides (1, 2)');
        expect(normalizePlan(textOnly(['Hook', 'Link in bio to try tenk', 'x']), config()).notes.some((n) => n.includes('reads like an ad'))).toBe(true);
    });

    it('says iPhone wherever a photo prompt means a phone', () => {
        expect(iphoneWording('Phone snapshot of a bench, a phone on the floor, two smartphones')).toBe('iPhone snapshot of a bench, an iPhone on the floor, two iPhones');
        expect(iphoneWording('iPhone photo, headphones on the bench')).toBe('iPhone photo, headphones on the bench');
    });

    it('keeps one numbering style: separate number blocks fold into "N. text" when the post mixes styles', () => {
        const slides = [
            { ...plan.slides[1]!, text: [block({ text: '1', y: 0.12, size: 0.045, maxLines: 1 }), block({ text: 'Pack the bag the night before.', y: 0.18 })] },
            { ...plan.slides[2]!, text: [block({ text: '2. Log your sets.', y: 0.1 })] },
        ];
        const out = unifyNumbering(slides);
        expect(out[0]?.text).toHaveLength(1);
        expect(out[0]?.text[0]).toMatchObject({ text: '1. Pack the bag the night before.', y: 0.12 });
        expect(out[1]?.text[0]?.text).toBe('2. Log your sets.');
        // Worded labels too: "Day 1" blocks fold into "Day 1: …" when another slide says "Day 4: …".
        const days = unifyNumbering([
            { ...plan.slides[1]!, text: [block({ text: 'Day 1', y: 0.1, size: 0.045, maxLines: 1 }), block({ text: 'You forgot where everything is.', y: 0.16 })] },
            { ...plan.slides[2]!, text: [block({ text: 'Day 4: log it, so next week you know where to restart', y: 0.1 })] },
        ]);
        expect(days[0]?.text.map((b) => b.text)).toEqual(['Day 1: You forgot where everything is.']);
                // Not mixed: left alone.
        expect(unifyNumbering([slides[0]!])).toEqual([slides[0]]);
    });

    it('allows one app slide at most and passes the standing style notes to the planner', () => {
        const two: SlidePlan = { ...plan, slides: [...plan.slides, { ...plan.slides[2]!, index: 4, purpose: 'rest timer' }] };
        const { plan: out, notes } = normalizePlan(two, config());
        expect(out.slides.filter((s) => s.background.source === 'screenshot')).toHaveLength(1);
        expect(out.slides[3]?.background).toMatchObject({ source: 'generate', prompt: 'An ordinary iPhone snapshot at the gym that fits: rest timer' });
        expect(notes).toContain('slide 4: a second app slide, so it gets a photo instead');
        const prompt = buildSlidesPrompt(config().product, { topic: 't', style: '- One app slide max.' }, config());
        expect(prompt).toContain("Michael's standing style notes (follow every one, in every slideshow):\n- One app slide max.");
    });
});

describe.skipIf(!hasChrome)('slides plan -> render -> edit (fake services)', () => {
    function stub(planReply: SlidePlan = plan) {
        const calls = { claude: [] as string[], images: [] as Record<string, unknown>[], pins: 0 };
        process.env.OPENROUTER_API_KEY = 'k';
        process.env.SUME_API_KEY = 'k';
        process.env.SCRAPECREATORS_API_KEY = 'k';
        process.env.SUME_BASE_URL = 'https://sume.test';
        const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
        const claude = (content: unknown) => json({ model: 'anthropic/claude-sonnet-5.5', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.01 } });
        vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
            if (url.startsWith('http://127.0.0.1')) return realFetch(url, init);
            if (url.startsWith('https://openrouter.ai')) {
                const system = JSON.parse(String(init?.body)).messages[0].content as string;
                const kind = system.includes('photo editor') ? 'pick' : system.includes('placing text') ? 'place' : system.includes('reviewing a slideshow') ? 'qa' : 'plan';
                calls.claude.push(kind);
                if (kind === 'plan') return claude(planReply);
                if (kind === 'pick') return claude({ slides: [{ index: 1, pins: ['q1p1-000001'], borrow: 'chest-height phone angle' }] });
                if (kind === 'place') return claude({ slides: [{ index: 1, blocks: [{ x: 0.1, y: 0.4, width: 0.7, anchor: 'top', align: 'center', size: 0.08 }], why: 'sky' }, { index: 2, blocks: [{ x: 0.08, y: 0.2, width: 0.76, anchor: 'top', align: 'left', size: 0.06 }], why: 'wall' }] });
                return claude({ slides: plan.slides.map((s) => ({ index: s.index, readable: 'pass', textPlacement: 'pass', typos: [], followsPlan: 'pass', looksReal: 'pass', organic: 'pass', artifacts: [], artifactSeverity: 'none', evidence: 'ok', regenerate: false, fixHint: '' })), setFlow: { verdict: 'pass', evidence: 'flows' }, summary: 'good' });
            }
            if (url.startsWith('https://api.scrapecreators.com/v1/pinterest/search')) {
                calls.pins++;
                return json({ success: true, credits_charged: 1, pins: [{ id: '000001', auto_alt_text: 'sunny gym', images: { '236x': { url: 'https://i.pinimg.com/236x/a.jpg', width: 236, height: 419 }, '736x': { url: 'https://i.pinimg.com/736x/a.jpg' } } }] });
            }
            if (url.startsWith('https://i.pinimg.com/')) return new Response(readFileSync(thumbJpg));
            if (url === 'https://sume.test/v1/image-router/generate') {
                calls.images.push(JSON.parse(String(init?.body)));
                return json({ data: { request_id: `job_${calls.images.length}`, sume_status: 'queued' } }, 202);
            }
            if (url.startsWith('https://sume.test/v1/jobs/') && url.endsWith('/status')) return json({ data: { sume_status: 'completed' } });
            if (url.startsWith('https://sume.test/v1/jobs/')) return json({ data: { result: { artifacts: [{ url: `https://media.sume.test/img/${url.split('/')[5]}.png`, type: 'image' }] } } });
            if (url === MASCOT.referenceUrl) return new Response('x', { status: 206 });
            if (url.startsWith('https://media.sume.test/')) return new Response(readFileSync(photoPng));
            throw new Error(`unexpected fetch ${url}`);
        });
        return calls;
    }

    it('plans with a free preview, renders once, reuses photos, and keeps hand edits', async () => {
        const calls = stub();
        const ctx = await createRun(config(), { root: join(dir, 'runs'), log: silentLogger });
        const planned = await slidesPlanStage(ctx, { topic: 'first gym day', icp: 'beginners getting back in shape' });
        expect(calls.claude).toEqual(['plan']);
        expect(planned.photos).toBe(2);
        expect(planned.estimatedUsd).toBe(0.16); // 2 photos x $0.04 + $0.08 of Claude
        expect(planned.previews).toHaveLength(3);
        expect(existsSync(planned.previewSheet)).toBe(true);
        expect(calls.images).toHaveLength(0);

        const first = await slidesRenderStage(ctx);
        expect(calls.claude).toEqual(['plan', 'pick', 'place', 'qa']);
        expect(calls.pins).toBe(1);
        expect(calls.images).toHaveLength(2);
        expect(calls.images[0]).toMatchObject({ model: 'nano-banana-2.1', aspect_ratio: '9:16', image_urls: ['https://i.pinimg.com/736x/a.jpg'] });
        expect(String(calls.images[0]?.prompt)).toContain('Feel to borrow: chest-height phone angle');
        expect(calls.images[1]?.image_urls).toBeUndefined();
        // The phone-look finish turns each photo into a 1080x1920 JPEG next to the untouched original.
        const bgs = await readJson<Record<string, { file: string }>>(ctx, 'slides/backgrounds.json');
        expect(bgs['1']?.file).toMatch(/slide-01\.jpg$/);
        expect(existsSync(bgs['1']!.file.replace(/\.jpg$/, '.raw.png'))).toBe(true);
        expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', bgs['1']!.file]).toString().trim()).toBe('1080,1920');
        expect(first).toMatchObject({ generated: 2, reused: 0, outcome: 'pass' });
        expect(first.slides).toHaveLength(3);
        const layout = await readJson<SlideLayout>(ctx, 'slides/layout.json');
        expect(layout['1']).toMatchObject({ source: 'auto', blocks: [{ y: 0.4, text: plan.slides[0]!.text[0]!.text }] });
        expect(layout['3']?.source).toBe('plan');
        expect((await readCosts(ctx)).filter((c) => c.service === 'sume')).toHaveLength(2);

        const edited = await slidesEditStage(ctx, { slide: 1, y: 0.3, text: 'Day one, simplified' });
        expect(edited.block).toMatchObject({ y: 0.3, text: 'Day one, simplified' });
        expect(edited.problems).toEqual([]);

        const second = await slidesRenderStage(ctx);
        expect(second).toMatchObject({ generated: 0, reused: 2 });
        expect(calls.images).toHaveLength(2);
        expect(calls.pins).toBe(1);
        expect((await readJson<SlideLayout>(ctx, 'slides/layout.json'))['1']).toMatchObject({ source: 'manual', blocks: [{ y: 0.3, text: 'Day one, simplified' }] });
    });

    it('draws character slides from the mascot reference, with no Pinterest and no photo grain', async () => {
        const characterPlan: SlidePlan = {
            ...plan, mode: 'character', textStyle: 'dark',
            slides: [
                { ...plan.slides[0]!, background: { source: 'character', prompt: 'waving nervously at a gym door', pinterestQuery: '', screenshot: '', textSpace: 'top' } },
                { ...plan.slides[1]!, background: { source: 'pinterest-ref', prompt: 'curling a tiny dumbbell, proud', pinterestQuery: 'gym', screenshot: '', textSpace: 'top' } },
                plan.slides[2]!,
            ],
        };
        const calls = stub(characterPlan);
        const ctx = await createRun(config({ slides: { chromePath: CHROME, mascot: MASCOT } }), { root: join(dir, 'runs-char'), log: silentLogger });
        const planned = await slidesPlanStage(ctx, { topic: 'first gym day', character: true });
        // The mode decides the visuals: the planner's stray pinterest-ref slide becomes a mascot slide.
        expect(planned.stored.plan.slides.map((x) => x.background.source)).toEqual(['character', 'character', 'character-app']);
        await slidesRenderStage(ctx);
        expect(calls.pins).toBe(0);
        // All three are mascot drawings; the app slide's iPhone is laid over the third.
        expect(calls.images).toHaveLength(3);
        expect(String(calls.images[2]?.prompt)).toContain('there is no phone, screen, tablet or other device anywhere in the image');
        // The compositor moves the centred mascot left over its own background colour and puts the iPhone on the right.
        const appSlide = readFileSync(join(ctx.dir, 'slides', 'final', 'slide-03.html'), 'utf8');
        expect(appSlide).toContain('class="phone side"');
        expect(appSlide).toContain('class="bg presenter"');
        // The fake drawing is solid #446688; JPEG may move each channel by a step or two.
        const fill = (await readJson<Record<string, { fill?: string }>>(ctx, 'slides/backgrounds.json'))['3']?.fill ?? '';
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16));
        expect([Math.abs(r! - 0x44), Math.abs(g! - 0x66), Math.abs(b! - 0x88)].every((d) => d <= 3)).toBe(true);
        for (const body of calls.images) {
            expect(body.image_urls).toEqual([MASCOT.referenceUrl]);
            expect(String(body.prompt)).toContain('The exact same character as in the reference image');
        }
        const bgs = await readJson<Record<string, { file: string }>>(ctx, 'slides/backgrounds.json');
        expect(bgs['1']?.file).toMatch(/\.jpg$/);
        expect(calls.claude).toContain('qa');
    });

    it('refuses to render over the per-set cap before spending anything', async () => {
        const calls = stub();
        const ctx = await createRun(config({ slides: { chromePath: CHROME, maxUsdPerSet: 0.05 } }), { root: join(dir, 'runs-cap'), log: silentLogger });
        await slidesPlanStage(ctx, { topic: 't' });
        await expect(slidesRenderStage(ctx)).rejects.toThrow(/over slides.maxUsdPerSet/);
        expect(calls.images).toHaveLength(0);
        expect(calls.pins).toBe(0);
    });
});

const photoPost = (images: string[]) => ({
    aweme_detail: {
        aweme_id: '7601858582111538435', desc: 'Ranking fitness apps', create_time: 1769900000,
        statistics: { play_count: 163615, collect_count: 759, digg_count: 2056, share_count: 34 },
        author: { unique_id: 'redbrogains', follower_count: 6031 },
        image_post_info: { images: images.map((u) => ({ display_image: { url_list: [`${u}.webp?x=1`, `${u}.jpeg?x=1`] } })) },
    },
});

const sourceFormat: SlideFormat = {
    mode: 'character', hookPattern: 'ranking X so you don\'t have to', hookText: 'Ranking Fitness Apps', textStyle: 'plain', textNotes: 'bold title, small verdict',
    look: 'a gold muscle mascot on light grey', slides: [{ index: 1, role: 'hook', shows: 'mascot on a bench', text: 'Ranking Fitness Apps', placement: 'top centre' }],
    productIntegration: 'app icons with stars', whyItWorks: 'rankings invite debate',
};

describe('remaking a slideshow that works', () => {
    it('reads every slide of a TikTok photo post, preferring the JPEG rendition', () => {
        const s = slideshowFromScrape(photoPost(['https://p16.tiktokcdn-us.com/a', 'https://p16.tiktokcdn-us.com/b']), 'https://www.tiktok.com/@redbrogains/photo/7601858582111538435');
        expect(s).toMatchObject({ handle: 'redbrogains', views: 163615, saves: 759, followers: 6031, posted: '2026-01-31' });
        expect(s?.images).toEqual(['https://p16.tiktokcdn-us.com/a.jpeg?x=1', 'https://p16.tiktokcdn-us.com/b.jpeg?x=1']);
        expect(slideshowFromScrape({ aweme_detail: { aweme_id: '1' } }, 'u')).toBeNull();
    });

    it('asks for the same format in new words, photos instead of characters, and never the source creator', () => {
        const brief = formatBrief(slideshowFromScrape(photoPost(['https://x/a']), 'u')!, sourceFormat);
        expect(brief).toContain('@redbrogains: 163,615 views, 759 saves');
        expect(brief).toContain('"mode": "character"');
        expect(brief).toContain('Never reuse their sentences');
        expect(brief).toContain('use photos instead');
        expect(brief).toContain('Never mention or show the source creator');
        expect(buildSlidesPrompt(config().product, { topic: 't', format: brief }, config())).toContain(brief);
    });

    it('draws the plain look as white text with only a soft shadow', () => {
        const html = slideHtml({ kind: 'placeholder', label: 'x' }, [block()], { textStyle: 'plain', font: 'poppins', fontsDir: join(dir, 'no-fonts') });
        expect(html).toContain('.t{color:#fff;font-weight:600;text-shadow:');
        expect(html).not.toContain('-webkit-text-stroke-color');
        expect(html).toContain('OUTLINE = false');
        // White plain text needs a darker backdrop behind an app screenshot (light UI blurs to light grey).
        expect(slideHtml({ kind: 'screenshot', path: '/x.png' }, [block()], { textStyle: 'plain', font: 'poppins', fontsDir: 'f' })).toContain('brightness(.5)');
        expect(slideHtml({ kind: 'screenshot', path: '/x.png' }, [block()], { textStyle: 'box', font: 'poppins', fontsDir: 'f' })).toContain('brightness(.8)');
    });

    it.skipIf(!hasChrome)('plans a remake: fetches the post, reads its format, and plans in that format', async () => {
        const claudeCalls: string[] = [];
        process.env.OPENROUTER_API_KEY = 'k';
        process.env.SCRAPECREATORS_API_KEY = 'k';
        const json = (d: unknown) => new Response(JSON.stringify(d));
        vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
            if (url.startsWith('http://127.0.0.1')) return realFetch(url, init);
            if (url.startsWith('https://api.scrapecreators.com/v2/tiktok/video')) return json({ success: true, credits_charged: 1, ...photoPost(['https://p16.tiktokcdn-us.com/a', 'https://p16.tiktokcdn-us.com/b']) });
            if (url.startsWith('https://p16.tiktokcdn-us.com/')) return new Response(readFileSync(thumbJpg));
            if (url.startsWith('https://openrouter.ai')) {
                const body = JSON.parse(String(init?.body));
                const isFormat = String(body.messages[0].content).includes('analyse short-form');
                claudeCalls.push(isFormat ? 'format' : JSON.stringify(body.messages[1].content));
                return json({ model: 'anthropic/claude-sonnet-5.5', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(isFormat ? sourceFormat : plan) } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } });
            }
            throw new Error(`unexpected fetch ${url}`);
        });
        const ctx = await createRun(config(), { root: join(dir, 'runs-remake'), log: silentLogger });
        const r = await slidesPlanStage(ctx, { topic: '', source: 'https://www.tiktok.com/@redbrogains/photo/7601858582111538435' });
        expect(claudeCalls[0]).toBe('format');
        expect(claudeCalls[1]).toContain('Copy the FORMAT of this slideshow');
        expect(r.stored.source).toMatchObject({ handle: 'redbrogains', mode: 'character', views: 163615 });
        expect(r.stored.topic).toContain('same subject as the source');
        expect(existsSync(join(ctx.dir, 'slides', 'source', 'source-02.jpg'))).toBe(true);
        expect(readFileSync(join(ctx.dir, 'slides', 'source.md'), 'utf8')).toContain('Hook: ranking X');
    });
});
