/**
 * Slide compositor: background (generated photo or a real app screenshot) plus text, laid out in HTML and
 * screenshotted by headless Chrome at exactly 1080x1920. Text positions come from the layout as fractions of the
 * frame; an in-page pass shrinks a block's font until it fits its maxLines, then reports the measured boxes so
 * QA can check them against TikTok's safe area. Fonts: Poppins or TikTok Sans (assets/fonts, both OFL from
 * github.com/google/fonts; a missing file falls back to the system font). Two TikTok text looks: "outline" (white with a thin black outline) and "box" (black text on white rounded boxes, line by line).
 */
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { TextBlock } from './schema.js';
import { type ChromePage } from './chrome.js';

export const FRAME = { width: 1080, height: 1920 };
/** Where a real app screenshot sits on its slide (fractions of the frame); text goes above it. */
export const PHONE = { top: 0.29, height: 0.56 };
/** On a mascot-presents-the-app slide the iPhone stands on the right; the mascot was drawn on the left. */
export const SIDE_PHONE = { left: 0.5, top: 0.33, height: 0.5 };
/** Where the whole (centred, full-body) mascot drawing goes, shrunk, beside the iPhone; its edges fade into the fill. */
const PRESENTER = { left: 0.04, top: 0.31, width: 0.56 };
const MIN_FONT = 0.03;

export type TextStyle = 'outline' | 'box' | 'plain' | 'dark';
// Box lines sit close enough that their padded boxes touch, like TikTok's joined text background.
const LINE_HEIGHT: Record<TextStyle, number> = { outline: 1.16, box: 1.3, plain: 1.22, dark: 1.12 };

export type SlideFont = 'poppins' | 'tiktok-sans';

/** Font files per family (weight is a range for variable fonts). Missing files fall back to the system font. */
const FONTS: Record<SlideFont, { family: string; files: { file: string; weight: string }[] }> = {
    poppins: { family: 'Poppins', files: [{ file: 'poppins/Poppins-SemiBold.ttf', weight: '600' }, { file: 'poppins/Poppins-Bold.ttf', weight: '700' }] },
    'tiktok-sans': { family: 'TikTok Sans', files: [{ file: 'tiktok-sans/TikTokSans-Variable.ttf', weight: '300 900' }] },
};

export interface SlideStyle {
    textStyle: TextStyle;
    font: SlideFont;
    fontsDir: string;
    /** TikTok's safe band (fractions of the height). When a slide's text runs past it, all its text moves together to fit. */
    safe?: { top: number; bottom: number };
}

export function fontFaces(fontsDir: string, font: SlideFont): string {
    const { family, files } = FONTS[font];
    return files
        .filter((f) => existsSync(join(fontsDir, f.file)))
        .map((f) => `@font-face{font-family:"${family}";font-weight:${f.weight};src:url("${pathToFileURL(resolve(fontsDir, f.file)).href}")}`)
        .join('\n');
}

export type SlideBackground =
    | { kind: 'photo'; path: string }
    | { kind: 'screenshot'; path: string }
    /** fill: the drawing's own background colour, shown where the moved mascot leaves a gap. */
    | { kind: 'character-app'; path: string | null; screenshot: string; fill?: string }
    | { kind: 'placeholder'; label: string; light?: boolean };

export interface BlockMetrics {
    index: number;
    fontPx: number;
    lines: number;
    overflow: boolean;
    /** Measured box in px. */
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface SlideMetrics {
    blocks: BlockMetrics[];
    /** The screenshot's box in px, on screenshot slides. */
    phone: { x: number; y: number; w: number; h: number } | null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slideHtml(bg: SlideBackground, blocks: TextBlock[], style: SlideStyle): string {
    const { width: W, height: H } = FRAME;
    const LH = LINE_HEIGHT[style.textStyle];
    const box = style.textStyle === 'box';
    const background =
        bg.kind === 'photo'
            ? `<img class="bg" src="${pathToFileURL(bg.path).href}">`
            : bg.kind === 'screenshot'
              ? `<img class="bg blur" src="${pathToFileURL(bg.path).href}"><img class="phone" id="phone" src="${pathToFileURL(bg.path).href}">`
              : bg.kind === 'character-app'
                ? `<div class="bg" style="background:${bg.fill ?? '#ececec'}"></div>${bg.path ? `<img class="bg presenter" src="${pathToFileURL(bg.path).href}">` : ''}<img class="phone side" id="phone" src="${pathToFileURL(bg.screenshot).href}">`
                : `<div class="bg ph${bg.light ? ' light' : ''}"></div><div class="label">${esc(bg.label)}</div>`;
    const texts = blocks
        .map((b, i) => `<div class="t" id="b${i}" data-size="${b.size}" data-lines="${b.maxLines}" data-anchor="${b.anchor}" data-y="${b.y}" style="left:${(b.x * W).toFixed(1)}px;width:${(b.width * W).toFixed(1)}px;text-align:${b.align}">${box ? `<span class="bgl">${esc(b.text)}</span><div class="fg"><span>${esc(b.text)}</span></div>` : esc(b.text)}</div>`)
        .join('\n');
    return `<!doctype html><html><head><meta charset="utf-8"><style>
${fontFaces(style.fontsDir, style.font)}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#111}
.bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.blur{filter:blur(48px) brightness(${style.textStyle === 'plain' ? '.5' : style.textStyle === 'dark' ? '1.15' : '.8'}) saturate(${style.textStyle === 'dark' ? '.6' : '1.05'}) sepia(.15);transform:scale(1.2)}
.phone{position:absolute;left:50%;transform:translateX(-50%);top:${(PHONE.top * H).toFixed(0)}px;height:${(PHONE.height * H).toFixed(0)}px;border-radius:56px;box-shadow:0 30px 90px rgba(0,0,0,.5)}
.ph{background:linear-gradient(160deg,#3a4150,#14161b)}
.ph.light{background:#ececec}
.presenter{inset:auto;left:${(PRESENTER.left * W).toFixed(0)}px;top:${(PRESENTER.top * H).toFixed(0)}px;width:${(PRESENTER.width * W).toFixed(0)}px;height:${(PRESENTER.width * W * 16 / 9).toFixed(0)}px;-webkit-mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 62%,transparent 100%);mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 62%,transparent 100%)}
.phone.side{left:${(SIDE_PHONE.left * W).toFixed(0)}px;transform:none;top:${(SIDE_PHONE.top * H).toFixed(0)}px;height:${(SIDE_PHONE.height * H).toFixed(0)}px;border-radius:46px;box-shadow:0 24px 60px rgba(0,0,0,.25)}
.label{position:absolute;left:70px;right:150px;bottom:420px;color:#9aa3b2;font:500 30px/1.3 -apple-system,Helvetica,Arial,sans-serif}
.t{position:absolute;top:0;font-family:"${FONTS[style.font].family}",-apple-system,"Helvetica Neue",Arial,sans-serif;line-height:${LH};white-space:pre-wrap;overflow-wrap:break-word}
${
    box
        ? `.t{color:#000;font-weight:600}
.t span{padding:.13em .38em;border-radius:.3em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.t .bgl{background:#fff;color:transparent}
.t .fg{position:absolute;inset:0}`
        : style.textStyle === 'dark'
          ? // Cartoon slideshows: bold black text straight on the light background, no box or outline.
            `.t{color:#111;font-weight:700;letter-spacing:-0.01em}`
          : style.textStyle === 'plain'
          ? // The look of most top slideshows: smaller white text, medium weight, only a soft shadow for contrast.
            `.t{color:#fff;font-weight:600;text-shadow:0 1px 3px rgba(0,0,0,.55),0 2px 14px rgba(0,0,0,.35)}`
          : `.t{color:#fff;font-weight:700;letter-spacing:-0.005em;paint-order:stroke fill;-webkit-text-stroke-color:#000}`
}
</style></head><body>
${background}
${texts}
<script>
window.__layout = async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  const W = ${W}, H = ${H}, MIN = ${MIN_FONT} * W, LH = ${LH}, OUTLINE = ${style.textStyle === 'outline'}, SAFE_TOP = ${(style.safe?.top ?? 0) * H}, SAFE_BOTTOM = ${(1 - (style.safe?.bottom ?? 0)) * H};
  const blocks = [...document.querySelectorAll('.t')].map((el, index) => {
    let px = Number(el.dataset.size) * W;
    const max = Number(el.dataset.lines);
    const lines = () => Math.round(el.getBoundingClientRect().height / (px * LH));
    // TikTok's outline is thin: about a tenth of the letter height, drawn behind the fill.
    const fit = () => { el.style.fontSize = px + 'px'; if (OUTLINE) el.style.webkitTextStrokeWidth = Math.max(3, px * 0.1) + 'px'; };
    fit();
    while ((lines() > max || el.scrollWidth > el.clientWidth + 1) && px > MIN) { px = Math.max(MIN, px * 0.95); fit(); }
    const h = el.getBoundingClientRect().height;
    const y = Number(el.dataset.y) * H;
    let top = el.dataset.anchor === 'top' ? y : el.dataset.anchor === 'middle' ? y - h / 2 : y - h;
    top = Math.min(Math.max(0, top), H - h);
    el.style.top = top + 'px';
    const r = el.getBoundingClientRect();
    return { index, el, fontPx: Math.round(px * 10) / 10, lines: lines(), overflow: lines() > max || el.scrollWidth > el.clientWidth + 1, x: r.x, y: r.y, w: r.width, h: r.height };
  });
  // Keep the slide's text inside the safe band, moving every block by the same amount so their spacing stays.
  if (blocks.length) {
    const top = Math.min(...blocks.map((b) => b.y)), bottom = Math.max(...blocks.map((b) => b.y + b.h));
    let shift = bottom > SAFE_BOTTOM ? SAFE_BOTTOM - bottom : 0;
    if (top + shift < SAFE_TOP) shift = SAFE_TOP - top;
    if (shift) for (const b of blocks) { b.y += shift; b.el.style.top = b.y + 'px'; }
  }
  for (const b of blocks) delete b.el;
  const p = document.getElementById('phone');
  const pr = p ? p.getBoundingClientRect() : null;
  return { blocks, phone: pr ? { x: pr.x, y: pr.y, w: pr.width, h: pr.height } : null };
};
</script></body></html>`;
}

/** Renders one slide to `pngPath` (and keeps its HTML next to it for debugging). Returns the measured layout. */
export async function composeSlide(page: ChromePage, bg: SlideBackground, blocks: TextBlock[], pngPath: string, style: SlideStyle): Promise<SlideMetrics> {
    const htmlPath = pngPath.replace(/\.png$/, '.html');
    await writeFile(htmlPath, slideHtml(bg, blocks, style));
    const metrics = (await page.load(pathToFileURL(htmlPath).href, FRAME.width, FRAME.height, 'window.__layout()')) as SlideMetrics;
    await page.screenshot(pngPath);
    return metrics;
}

/** One image with every slide side by side, for a quick look on a phone. */
export async function contactSheet(page: ChromePage, slides: string[], outPath: string): Promise<void> {
    const w = 270;
    const h = 480;
    const gap = 14;
    const width = gap + slides.length * (w + gap);
    const height = h + 2 * gap + 40;
    const cells = slides
        .map((p, i) => `<div class="c" style="left:${gap + i * (w + gap)}px"><img src="${pathToFileURL(p).href}"><span>${i + 1}</span></div>`)
        .join('');
    const htmlPath = outPath.replace(/\.(png|jpg)$/, '.html');
    await writeFile(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;background:#0d0f12;overflow:hidden}
.c{position:absolute;top:${gap}px;width:${w}px}
.c img{width:${w}px;height:${h}px;border-radius:14px;display:block}
.c span{display:block;text-align:center;color:#c9cfd8;font:600 24px -apple-system,Helvetica,Arial;margin-top:8px}
</style></head><body>${cells}</body></html>`);
    await page.load(pathToFileURL(htmlPath).href, width, height, "Promise.all([...document.images].map((i) => i.decode().catch(() => {})))");
    await page.screenshot(outPath);
}

/** Deterministic layout checks on one slide's measured text. */
export function layoutProblems(m: SlideMetrics, safe: { top: number; bottom: number; left: number; right: number }): string[] {
    const { width: W, height: H } = FRAME;
    const out: string[] = [];
    const inside = { x0: safe.left * W, x1: (1 - safe.right) * W, y0: safe.top * H, y1: (1 - safe.bottom) * H };
    for (const b of m.blocks) {
        if (b.overflow) out.push(`text ${b.index + 1} doesn't fit its lines even at the smallest size`);
        // Right-aligned text can't avoid the right edge entirely, so allow the box to touch it but not the glyphs: 2% slack.
        if (b.x < inside.x0 - 2 || b.x + b.w > inside.x1 + W * 0.02 || b.y < inside.y0 - 2 || b.y + b.h > inside.y1 + 2) out.push(`text ${b.index + 1} is outside TikTok's safe area`);
        if (m.phone && b.y + b.h > m.phone.y + 8 && b.y < m.phone.y + m.phone.h) out.push(`text ${b.index + 1} overlaps the app screenshot`);
    }
    for (let i = 0; i < m.blocks.length; i++) {
        for (let j = i + 1; j < m.blocks.length; j++) {
            const a = m.blocks[i] as BlockMetrics;
            const b = m.blocks[j] as BlockMetrics;
            if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`texts ${i + 1} and ${j + 1} overlap`);
        }
    }
    return out;
}
