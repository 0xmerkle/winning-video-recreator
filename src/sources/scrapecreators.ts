/**
 * Scrape Creators (https://docs.scrapecreators.com) as the source for picked links: one call per video gives
 * stats, a direct CDN download URL and (optionally) the transcript. Auth: `x-api-key: SCRAPECREATORS_API_KEY`.
 *  - TikTok:    GET /v2/tiktok/video?url=&get_transcript=true -> aweme_detail (+ transcript, WebVTT)
 *  - Instagram: GET /v1/instagram/post?url= -> data.xdt_shortcode_media; GET /v2/instagram/media/transcript?url=
 * CDN URLs expire, so the download stage must run right after (the `link` and `all` commands do).
 */
import { getSecret } from '../lib/env.js';
import type { Video } from '../types.js';
import type { ParsedLink } from './links.js';

export const SC_BASE = 'https://api.scrapecreators.com';

type Json = Record<string, unknown>;

function dig(obj: unknown, ...path: (string | number)[]): unknown {
    let cur = obj;
    for (const p of path) {
        if (cur === null || cur === undefined) return undefined;
        cur = (cur as Record<string | number, unknown>)[p];
    }
    return cur;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const iso = (ts: unknown): string | null => (typeof ts === 'number' && ts > 0 ? new Date(ts * 1000).toISOString() : null);

/** Plain text from a WebVTT transcript (drops the header, cue numbers and timings). */
export function vttText(vtt: unknown): string | null {
    if (typeof vtt !== 'string' || !vtt.trim()) return null;
    const text = vtt
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.includes('-->') && l.trim() !== 'WEBVTT' && !/^\d+$/.test(l.trim()))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text || null;
}

export function normalizeScTikTok(data: Json, link: ParsedLink): Video | null {
    const a = data.aweme_detail as Json | undefined;
    if (!a?.aweme_id) return null;
    const st = (a.statistics ?? {}) as Json;
    const handle = String(dig(a, 'author', 'unique_id') ?? '');
    const id = String(a.aweme_id);
    const sources = [...((dig(a, 'video', 'play_addr', 'url_list') as string[] | undefined) ?? []), ...((dig(a, 'video', 'download_addr', 'url_list') as string[] | undefined) ?? [])];
    return {
        id: `tiktok:${id}`, platform: 'tiktok', nativeId: id, handle,
        url: link.url, caption: String(a.desc ?? ''), hashtags: [],
        postedAt: iso(a.create_time), durationSeconds: num(dig(a, 'video', 'duration')) !== null ? (dig(a, 'video', 'duration') as number) / 1000 : null,
        width: num(dig(a, 'video', 'width')), height: num(dig(a, 'video', 'height')),
        views: num(st.play_count) ?? 0, likes: num(st.digg_count) ?? 0, comments: num(st.comment_count) ?? 0,
        shares: num(st.share_count), saves: num(st.collect_count), followers: num(dig(a, 'author', 'follower_count')) || null,
        videoUrl: sources[0] ?? null, coverUrl: null, subtitleUrls: [],
        transcript: vttText(data.transcript),
        isPinned: false, isPaid: Boolean(a.is_ads), hasShopProduct: false, music: null,
    };
}

export function normalizeScInstagram(data: Json, link: ParsedLink, transcript: string | null): Video | null {
    const m = dig(data, 'data', 'xdt_shortcode_media') as Json | undefined;
    if (!m?.id) return null;
    return {
        id: `instagram:${m.id}`, platform: 'instagram', nativeId: String(m.id), handle: String(dig(m, 'owner', 'username') ?? ''),
        url: link.url, caption: String(dig(m, 'edge_media_to_caption', 'edges', 0, 'node', 'text') ?? ''), hashtags: [],
        postedAt: iso(m.taken_at_timestamp), durationSeconds: num(m.video_duration),
        width: num(dig(m, 'dimensions', 'width')), height: num(dig(m, 'dimensions', 'height')),
        views: num(m.video_play_count) ?? num(m.video_view_count) ?? 0,
        likes: Math.max(0, num(dig(m, 'edge_media_preview_like', 'count')) ?? 0),
        comments: num(dig(m, 'edge_media_to_comment', 'count')) ?? num(dig(m, 'edge_media_preview_comment', 'count')) ?? 0,
        shares: null, saves: null, followers: num(dig(m, 'owner', 'edge_followed_by', 'count')),
        videoUrl: typeof m.video_url === 'string' ? m.video_url : null, coverUrl: typeof m.display_url === 'string' ? m.display_url : null,
        subtitleUrls: [], transcript, isPinned: false, isPaid: Boolean(m.is_paid_partnership), hasShopProduct: false, music: null,
    };
}

export class ScrapeCreatorsClient {
    private readonly key: string;
    private readonly base: string;
    credits = 0;

    constructor(opts: { apiKey?: string; baseUrl?: string } = {}) {
        this.key = opts.apiKey ?? getSecret('SCRAPECREATORS_API_KEY');
        this.base = opts.baseUrl ?? process.env.SCRAPECREATORS_BASE_URL ?? SC_BASE;
    }

    async get(path: string, params: Record<string, string>): Promise<Json> {
        const res = await fetch(`${this.base}${path}?${new URLSearchParams(params)}`, { headers: { 'x-api-key': this.key }, signal: AbortSignal.timeout(90_000) });
        if (!res.ok) throw new Error(`Scrape Creators ${path} -> ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        const data = (await res.json()) as Json;
        if (data.success === false) throw new Error(`Scrape Creators ${path}: ${String(data.message ?? data.error ?? 'failed').slice(0, 200)}`);
        this.credits += num(data.credits_charged) ?? 0;
        return data;
    }

    async video(link: ParsedLink): Promise<Video | null> {
        if (link.platform === 'tiktok') return normalizeScTikTok(await this.get('/v2/tiktok/video', { url: link.url, get_transcript: 'true' }), link);
        const post = await this.get('/v1/instagram/post', { url: link.url });
        let transcript: string | null = null;
        try {
            const t = await this.get('/v2/instagram/media/transcript', { url: link.url });
            transcript = (dig(t, 'transcripts', 0, 'text') as string | undefined) ?? null;
        } catch {
            // No speech or not available: the analyzer works from frames alone.
        }
        return normalizeScInstagram(post, link, transcript);
    }
}
