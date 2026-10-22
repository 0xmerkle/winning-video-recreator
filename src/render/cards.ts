/**
 * Text rendering with @napi-rs/canvas. We draw overlays to transparent PNGs and composite them with
 * ffmpeg's overlay filter, which works on any ffmpeg build (many Homebrew builds lack drawtext/libass).
 */
import { writeFile } from 'node:fs/promises';

import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';

function wrap(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
        let line = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > maxWidth && line) {
                lines.push(line);
                line = word;
            } else line = test;
        }
        if (line) lines.push(line);
    }
    return lines;
}

export type OverlayStyle = 'outline' | 'box';

/** Heuristic mapping from the breakdown's free-text style description to one of our two native looks. */
export function overlayLook(textStyle: string): { style: OverlayStyle; position: 'top' | 'middle' | 'bottom' } {
    const s = textStyle.toLowerCase();
    const style: OverlayStyle = /box|background|highlight|bubble|label|banner/.test(s) ? 'box' : 'outline';
    const position = /bottom|lower/.test(s) ? 'bottom' : /center|middle/.test(s) ? 'middle' : 'top';
    return { style, position };
}

/** TikTok-native style text overlay as a full-frame transparent PNG. */
export async function renderTextOverlay(path: string, text: string, opts: { width: number; height: number; textStyle: string }): Promise<void> {
    const { width, height } = opts;
    const { style, position } = overlayLook(opts.textStyle);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const fontSize = Math.round(width * 0.058);
    ctx.font = `bold ${fontSize}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrap(ctx, text, width * 0.8);
    const lineH = fontSize * 1.25;
    const blockH = lines.length * lineH;
    const centerY = position === 'top' ? height * 0.24 : position === 'bottom' ? height * 0.72 : height * 0.45;
    let y = centerY - blockH / 2 + lineH / 2;
    for (const line of lines) {
        if (style === 'box') {
            const w = ctx.measureText(line).width + fontSize * 0.7;
            ctx.fillStyle = 'rgba(255,255,255,0.96)';
            ctx.beginPath();
            ctx.roundRect(width / 2 - w / 2, y - lineH / 2, w, lineH, fontSize * 0.25);
            ctx.fill();
            ctx.fillStyle = '#111';
            ctx.fillText(line, width / 2, y);
        } else {
            ctx.lineJoin = 'round';
            ctx.lineWidth = fontSize * 0.16;
            ctx.strokeStyle = '#000';
            ctx.strokeText(line, width / 2, y);
            ctx.fillStyle = '#fff';
            ctx.fillText(line, width / 2, y);
        }
        y += lineH;
    }
    await writeFile(path, await canvas.encode('png'));
}

const PALETTE = ['#2b2d42', '#3d405b', '#264653', '#5f0f40', '#14213d', '#283618', '#3a0ca3', '#7f5539'];

/** Placeholder frame for mock mode: shows what the real shot will contain. */
export async function renderMockCard(
    path: string,
    info: { index: number; total: number; beat: string; framing: string; camera: string; prompt: string; line: string; seconds: number; model: string },
    size: { width: number; height: number },
): Promise<void> {
    const { width, height } = size;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = PALETTE[(info.index - 1) % PALETTE.length] as string;
    ctx.fillRect(0, 0, width, height);
    const pad = width * 0.07;
    const small = Math.round(width * 0.032);
    const big = Math.round(width * 0.075);

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `bold ${small}px ${FONT_STACK}`;
    wrap(ctx, `MOCK RENDER · would call ${info.model}`, width - pad * 2).forEach((line, i) => ctx.fillText(line, pad, pad + small * (1 + i * 1.35)));
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${big}px ${FONT_STACK}`;
    ctx.fillText(`SHOT ${info.index}/${info.total}`, pad, height * 0.36);
    ctx.font = `bold ${Math.round(big * 0.55)}px ${FONT_STACK}`;
    ctx.fillText(`${info.beat.toUpperCase()} · ${info.seconds.toFixed(1)}s`, pad, height * 0.36 + big);
    ctx.font = `${small}px ${FONT_STACK}`;
    let y = height * 0.36 + big * 1.9;
    for (const line of wrap(ctx, `${info.framing} · ${info.camera}`, width - pad * 2)) {
        ctx.fillText(line, pad, y);
        y += small * 1.35;
    }
    y += small;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (const line of wrap(ctx, info.prompt, width - pad * 2).slice(0, 12)) {
        ctx.fillText(line, pad, y);
        y += small * 1.35;
    }
    if (info.line) {
        y += small;
        ctx.fillStyle = '#ffd166';
        for (const line of wrap(ctx, `VO: "${info.line}"`, width - pad * 2).slice(0, 5)) {
            ctx.fillText(line, pad, y);
            y += small * 1.35;
        }
    }
    await writeFile(path, await canvas.encode('png'));
}
