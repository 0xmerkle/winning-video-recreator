import type { Config } from '../config.js';
import type { Platform, Video } from '../types.js';
import { buildTikTokInput } from './tiktok.js';

/** A video the user picked by URL (a format they found or tried themselves), with an optional note on why it works. */
export interface PickedLink {
    url: string;
    note: string;
}

export interface ParsedLink extends PickedLink {
    platform: Platform;
    /** Native video id when the URL contains one (short links like vm.tiktok.com don't). */
    nativeId: string | null;
}

export function parseLink(link: PickedLink): ParsedLink {
    let url: URL;
    try {
        url = new URL(link.url.trim());
    } catch {
        throw new Error(`Not a URL: ${link.url}`);
    }
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
        const id = url.pathname.match(/\/(?:video|photo)\/(\d+)/)?.[1] ?? null;
        return { ...link, url: url.toString(), platform: 'tiktok', nativeId: id };
    }
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
        // Instagram ids in our Video are numeric; the URL has the shortcode, which we match on instead.
        const code = url.pathname.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
        if (!code) throw new Error(`Not an Instagram post or reel URL: ${link.url}`);
        return { ...link, url: url.toString(), platform: 'instagram', nativeId: code };
    }
    throw new Error(`Only TikTok and Instagram links are supported: ${link.url}`);
}

/** clockworks/tiktok-scraper input for specific posts, with the same download and subtitle options as profile scrapes. */
export function buildTikTokPostInput(links: ParsedLink[], config: Config): Record<string, unknown> {
    const { profiles: _p, resultsPerPage: _r, profileScrapeSections: _s, profileSorting: _o, excludePinnedPosts: _e, oldestPostDateUnified: _d, ...rest } = buildTikTokInput('', config);
    return { ...rest, postURLs: links.map((l) => l.url), resultsPerPage: links.length };
}

/** apify/instagram-scraper input for specific posts or reels (the reel scraper only takes profiles). */
export function buildInstagramPostInput(links: ParsedLink[]): Record<string, unknown> {
    return { directUrls: links.map((l) => l.url), resultsType: 'posts', resultsLimit: 1, addParentData: false };
}

/** Matches a scraped video back to the link it came from: by id or shortcode, or by position when there is only one link. */
export function matchLink(video: Video, links: ParsedLink[], shortCode?: string): ParsedLink | undefined {
    const same = links.filter((l) => l.platform === video.platform);
    const byId = same.find((l) => l.nativeId && (l.nativeId === video.nativeId || l.nativeId === shortCode || video.url.includes(l.nativeId)));
    return byId ?? (same.length === 1 ? same[0] : undefined);
}

/** Marks a video as user-picked so ranking always selects it. */
export function asPicked(video: Video, link: ParsedLink | undefined): Video {
    return { ...video, pick: { link: link?.url ?? video.url, note: link?.note ?? '' } };
}
