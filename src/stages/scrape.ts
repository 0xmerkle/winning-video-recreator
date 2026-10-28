import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { ApifyClient } from 'apify-client';

import { getSecret } from '../lib/env.js';
import { addCost, type RunContext, writeJson } from '../run.js';
import { buildInstagramInput, type InstagramReelItem, normalizeInstagram } from '../sources/instagram.js';
import { asPicked, buildInstagramPostInput, buildTikTokPostInput, matchLink, parseLink } from '../sources/links.js';
import { ScrapeCreatorsClient } from '../sources/scrapecreators.js';
import { buildTikTokInput, normalizeTikTok, type TikTokItem } from '../sources/tiktok.js';
import type { Video } from '../types.js';

export interface ScrapeResult {
    videos: Video[];
    perAccount: { platform: string; handle: string; count: number; runId?: string; error?: string }[];
}

async function callActor(ctx: RunContext, client: ApifyClient, actor: string, input: Record<string, unknown>, label: string) {
    ctx.log.info(`Apify: running ${actor}`, { label });
    const run = await client.actor(actor).call(input, {
        maxTotalChargeUsd: ctx.config.scrape.maxChargeUsdPerRun,
        waitSecs: 900,
    });
    if (run.status !== 'SUCCEEDED') throw new Error(`${actor} run ${run.id} ended with status ${run.status}`);
    const { items } = await client.dataset(run.defaultDatasetId).listItems({ clean: true });
    const usd = typeof run.usageTotalUsd === 'number' ? run.usageTotalUsd : 0;
    await addCost(ctx, { service: 'apify', item: `${actor} ${label}`, usd, estimated: typeof run.usageTotalUsd !== 'number' });
    return { runId: run.id, items };
}

async function instagramFollowers(ctx: RunContext, client: ApifyClient, handles: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!handles.length || !ctx.config.scrape.instagramFollowers) return out;
    try {
        const { items } = await callActor(ctx, client, ctx.config.scrape.instagramProfileActor, { usernames: handles }, `profiles:${handles.join(',')}`);
        for (const item of items as { username?: string; followersCount?: number }[]) {
            if (item.username && typeof item.followersCount === 'number') out.set(item.username.toLowerCase(), item.followersCount);
        }
    } catch (error) {
        ctx.log.warn('Instagram follower lookup failed; engagement rate falls back to views', { error: String(error) });
    }
    return out;
}

export async function scrapeFromApify(ctx: RunContext): Promise<ScrapeResult> {
    const client = new ApifyClient({ token: getSecret('APIFY_TOKEN') });
    const { accounts } = ctx.config;
    const igFollowers = await instagramFollowers(
        ctx,
        client,
        accounts.filter((a) => a.platform === 'instagram').map((a) => a.handle),
    );

    const perAccount: ScrapeResult['perAccount'] = [];
    const videos: Video[] = [];
    // Accounts run in parallel; each Actor run is capped by maxChargeUsdPerRun.
    const results = await Promise.allSettled(
        accounts.map(async (account) => {
            const input = account.platform === 'tiktok' ? buildTikTokInput(account.handle, ctx.config) : buildInstagramInput(account.handle, ctx.config);
            const actor = account.platform === 'tiktok' ? ctx.config.scrape.tiktokActor : ctx.config.scrape.instagramActor;
            const { runId, items } = await callActor(ctx, client, actor, input, `${account.platform}:${account.handle}`);
            await writeJson(ctx, `scrape/raw-${account.platform}-${account.handle}.json`, items);
            const normalized =
                account.platform === 'tiktok'
                    ? (items as TikTokItem[]).map((i) => normalizeTikTok(i, account.handle))
                    : (items as InstagramReelItem[]).map((i) => normalizeInstagram(i, account.handle, igFollowers.get(account.handle.toLowerCase()) ?? null));
            return { account, runId, videos: normalized.filter((v): v is Video => v !== null) };
        }),
    );
    results.forEach((r, i) => {
        const account = accounts[i] as (typeof accounts)[number];
        if (r.status === 'fulfilled') {
            videos.push(...r.value.videos);
            perAccount.push({ platform: account.platform, handle: account.handle, count: r.value.videos.length, runId: r.value.runId });
        } else {
            ctx.log.error(`Scrape failed for ${account.platform}:${account.handle}`, { error: String(r.reason) });
            perAccount.push({ platform: account.platform, handle: account.handle, count: 0, error: String(r.reason) });
        }
    });
    // Picked links go last, so when an account scrape returned the same video, the picked copy wins the dedup.
    const picked = await scrapeLinks(ctx, client, igFollowers);
    return { videos: [...videos, ...picked.videos], perAccount: [...perAccount, ...picked.perAccount] };
}

/** Fetches the user's picked links: one Actor run per platform, with the video stored for download like profile scrapes. */
async function scrapeLinks(ctx: RunContext, client: ApifyClient, igFollowers: Map<string, number>): Promise<ScrapeResult> {
    const links = ctx.config.links.map(parseLink);
    const out: ScrapeResult = { videos: [], perAccount: [] };
    for (const platform of ['tiktok', 'instagram'] as const) {
        const batch = links.filter((l) => l.platform === platform);
        if (!batch.length) continue;
        try {
            const input = platform === 'tiktok' ? buildTikTokPostInput(batch, ctx.config) : buildInstagramPostInput(batch);
            const actor = platform === 'tiktok' ? ctx.config.scrape.tiktokActor : ctx.config.scrape.instagramPostActor;
            const { runId, items } = await callActor(ctx, client, actor, input, `${platform}:links`);
            await writeJson(ctx, `scrape/raw-${platform}-links.json`, items);
            const found: Video[] = [];
            for (const item of items) {
                const video = platform === 'tiktok' ? normalizeTikTok(item as TikTokItem, '') : normalizeInstagram(item as InstagramReelItem, '', null);
                if (!video) continue;
                const withFollowers = video.followers === null ? { ...video, followers: igFollowers.get(video.handle.toLowerCase()) ?? null } : video;
                found.push(asPicked(withFollowers, matchLink(video, batch, (item as InstagramReelItem).shortCode)));
            }
            const missing = batch.filter((l) => !found.some((v) => v.pick?.link === l.url));
            if (missing.length) ctx.log.warn(`No video returned for ${missing.length} link(s) (photo posts, private or deleted?)`, { links: missing.map((l) => l.url) });
            out.videos.push(...found);
            out.perAccount.push({ platform, handle: '(links)', count: found.length, runId });
        } catch (error) {
            ctx.log.error(`Scrape failed for ${platform} links`, { error: String(error) });
            out.perAccount.push({ platform, handle: '(links)', count: 0, error: String(error) });
        }
    }
    return out;
}

export async function scrapeFromFixtures(ctx: RunContext, path: string): Promise<ScrapeResult> {
    const videos = JSON.parse(await readFile(resolve(path), 'utf8')) as Video[];
    const wanted = new Set(ctx.config.accounts.map((a) => `${a.platform}:${a.handle.toLowerCase()}`));
    const kept = videos.filter((v) => wanted.has(`${v.platform}:${v.handle.toLowerCase()}`));
    const perAccount: ScrapeResult['perAccount'] = ctx.config.accounts.map((a) => ({
        platform: a.platform,
        handle: a.handle,
        count: kept.filter((v) => v.platform === a.platform && v.handle.toLowerCase() === a.handle.toLowerCase()).length,
    }));
    const links = ctx.config.links.map(parseLink);
    const picked = links.flatMap((l) => {
        const v = videos.find((x) => x.platform === l.platform && (x.url === l.url || (l.nativeId !== null && (x.nativeId === l.nativeId || x.url.includes(l.nativeId)))));
        return v ? [asPicked(v, l)] : [];
    });
    if (links.length) perAccount.push({ platform: 'links', handle: '(links)', count: picked.length });
    return { videos: [...kept, ...picked], perAccount };
}

/** Picked links through Scrape Creators: one call per link (stats, CDN video URL, transcript). */
export async function scrapeFromScrapeCreators(ctx: RunContext, client = new ScrapeCreatorsClient()): Promise<ScrapeResult> {
    if (ctx.config.accounts.length) throw new Error('scrape.source=scrapecreators handles links only; remove accounts or use scrape.source=apify');
    const videos: Video[] = [];
    const perAccount: ScrapeResult['perAccount'] = [];
    for (const link of ctx.config.links.map(parseLink)) {
        try {
            const video = await client.video(link);
            if (video) videos.push(asPicked(video, link));
            else ctx.log.warn(`No video returned for ${link.url} (photo post, private or deleted?)`);
        } catch (error) {
            ctx.log.error(`Scrape Creators failed for ${link.url}`, { error: String(error) });
            perAccount.push({ platform: link.platform, handle: '(links)', count: 0, error: String(error) });
        }
    }
    perAccount.push({ platform: 'links', handle: '(links)', count: videos.length });
    // Scrape Creators bills credits, not dollars; the ledger keeps the count in the item text.
    await addCost(ctx, { service: 'scrapecreators', item: `links: ${client.credits} credits`, usd: 0, estimated: true });
    return { videos, perAccount };
}

/** Stage 1: scrape each configured account and write scrape/videos.json (normalized Video[]). */
export async function scrapeStage(ctx: RunContext): Promise<ScrapeResult> {
    const fixtures = ctx.config.scrape.fixtures;
    const source = ctx.config.scrape.source;
    const result = fixtures ? await scrapeFromFixtures(ctx, fixtures) : source === 'scrapecreators' ? await scrapeFromScrapeCreators(ctx) : await scrapeFromApify(ctx);
    const dedup = [...new Map(result.videos.map((v) => [v.id, v])).values()];
    await writeJson(ctx, 'scrape/videos.json', dedup);
    await writeJson(ctx, 'scrape/summary.json', { source: fixtures ? `fixtures:${fixtures}` : source, perAccount: result.perAccount, total: dedup.length });
    ctx.log.info(`Scraped ${dedup.length} videos`, { source: fixtures ? 'fixtures' : source });
    if (dedup.length === 0) throw new Error('No videos scraped. Check account handles, links and scrape/summary.json.');
    return { ...result, videos: dedup };
}
