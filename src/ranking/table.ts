import type { RankedVideo } from '../types.js';

export function compact(n: number | null): string {
    if (n === null) return '-';
    const abs = Math.abs(n);
    if (abs >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
    if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const oneLine = (s: string, max: number) => {
    const flat = s.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export function rankedTableMarkdown(ranked: RankedVideo[], selected: RankedVideo[]): string {
    const picked = new Set(selected.map((s) => s.video.id));
    const header =
        '| # | Score | Platform | Account | Views | Likes | Comments | Shares | L:C | S:C | Eng. rate | Outlier | Flags | Caption |\n' +
        '|---|------:|----------|---------|------:|------:|---------:|-------:|----:|----:|----------:|--------:|-------|---------|';
    const rows = ranked.map((r) => {
        const s = r.signals;
        const v = r.video;
        const flags = [picked.has(v.id) ? 'SELECTED' : '', v.isPaid ? 'paid' : '', v.isPinned ? 'pinned' : '', v.hasShopProduct ? 'shop' : '']
            .filter(Boolean)
            .join(' ');
        return `| ${r.rank} | ${r.score.toFixed(1)} | ${v.platform} | @${v.handle} | ${compact(s.views)} | ${compact(s.likes)} | ${compact(s.comments)} | ${compact(s.shares)} | ${compact(s.likeCommentRatio)} | ${compact(s.shareCommentRatio)} | ${pct(s.engagementRate)} (${s.engagementBasis === 'followers' ? 'fol' : 'views'}) | ${s.outlierScore.toFixed(2)}x | ${flags} | [${oneLine(v.caption, 50).replace(/\|/g, '/') || 'link'}](${v.url}) |`;
    });
    return [header, ...rows].join('\n');
}

export function rankedTableConsole(ranked: RankedVideo[], selected: RankedVideo[], limit = 20): string {
    const picked = new Set(selected.map((s) => s.video.id));
    const cols = ['#', 'score', 'plat', 'account', 'views', 'likes', 'cmts', 'shares', 'eng', 'outlier', 'caption'];
    const rows = ranked.slice(0, limit).map((r) => [
        `${picked.has(r.video.id) ? '*' : ' '}${r.rank}`,
        r.score.toFixed(1),
        r.video.platform === 'tiktok' ? 'TT' : 'IG',
        `@${r.video.handle}`,
        compact(r.signals.views),
        compact(r.signals.likes),
        compact(r.signals.comments),
        compact(r.signals.shares),
        pct(r.signals.engagementRate),
        `${r.signals.outlierScore.toFixed(2)}x`,
        oneLine(r.video.caption, 40),
    ]);
    const widths = cols.map((c, i) => Math.max(c.length, ...rows.map((row) => (row[i] ?? '').length)));
    const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ');
    return [line(cols), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}
