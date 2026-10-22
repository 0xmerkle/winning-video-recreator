/** Parses WebVTT into "[mm:ss] text" lines, dropping cue settings and duplicate rolling lines. */
export interface Cue {
    start: number;
    end: number;
    text: string;
}

function toSeconds(ts: string): number {
    const parts = ts.trim().split(':').map(Number);
    return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function parseVtt(vtt: string): Cue[] {
    const cues: Cue[] = [];
    const blocks = vtt.replace(/\r/g, '').split(/\n\n+/);
    for (const block of blocks) {
        const lines = block.split('\n').filter(Boolean);
        const timeIdx = lines.findIndex((l) => l.includes('-->'));
        if (timeIdx === -1) continue;
        const [a, b] = (lines[timeIdx] as string).split('-->');
        if (!a || !b) continue;
        const text = lines
            .slice(timeIdx + 1)
            .join(' ')
            .replace(/<[^>]+>/g, '')
            .trim();
        if (!text) continue;
        const start = toSeconds(a);
        const end = toSeconds(b.trim().split(/\s+/)[0] ?? '0');
        const prev = cues.at(-1);
        if (prev && prev.text === text) {
            prev.end = end;
            continue;
        }
        cues.push({ start, end, text });
    }
    return cues;
}

export function formatTimestamp(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = (seconds % 60).toFixed(1).padStart(4, '0');
    return `${String(m).padStart(2, '0')}:${s}`;
}

export function vttToTranscript(vtt: string): string {
    return parseVtt(vtt)
        .map((c) => `[${formatTimestamp(c.start)}] ${c.text}`)
        .join('\n');
}
