import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { ApifyClient } from 'apify-client';

import { getSecret } from '../lib/env.js';
import { addCost, type RunContext, writeJson } from '../run.js';
import { buildInstagramInput, buildInstagramReelUrlInput, type InstagramReelItem, normalizeInstagram } from '../sources/instagram.js';
import { buildTikTokInput, buildTikTokPostInput, normalizeTikTok, type TikTokItem } from '../sources/tiktok.js';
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

/** Which scraper a post URL belongs to. */
export function urlPlatform(url: string): 'tiktok' | 'instagram' {
    const host = new URL(url).host.toLowerCase();
    if (host.endsWith('tiktok.com')) return 'tiktok';
    if (host.endsWith('instagram.com')) return 'instagram';
    throw new Error(`Not a TikTok or Instagram URL: ${url}`);
}

/** Copy mode: scrape exactly the given posts, one Actor run per platform. */
async function scrapeUrls(ctx: RunContext, client: ApifyClient, urls: string[]): Promise<ScrapeResult> {
    const videos: Video[] = [];
    const perAccount: ScrapeResult['perAccount'] = [];
    for (const platform of ['tiktok', 'instagram'] as const) {
        const mine = urls.filter((u) => urlPlatform(u) === platform);
        if (!mine.length) continue;
        try {
            const input = platform === 'tiktok' ? buildTikTokPostInput(mine, ctx.config) : buildInstagramReelUrlInput(mine, ctx.config);
            const actor = platform === 'tiktok' ? ctx.config.scrape.tiktokActor : ctx.config.scrape.instagramActor;
            const { runId, items } = await callActor(ctx, client, actor, input, `${platform}:urls`);
            await writeJson(ctx, `scrape/raw-${platform}-urls.json`, items);
            const normalized = platform === 'tiktok' ? (items as TikTokItem[]).map((i) => normalizeTikTok(i, 'unknown')) : (items as InstagramReelItem[]).map((i) => normalizeInstagram(i, 'unknown'));
            const found = normalized.filter((v): v is Video => v !== null);
            videos.push(...found);
            perAccount.push({ platform, handle: 'urls', count: found.length, runId });
            if (found.length < mine.length) ctx.log.warn(`Only ${found.length} of ${mine.length} ${platform} URL(s) came back; private, deleted or a photo post?`);
        } catch (error) {
            ctx.log.error(`Scrape failed for ${platform} URLs`, { error: String(error) });
            perAccount.push({ platform, handle: 'urls', count: 0, error: String(error) });
        }
    }
    return { videos, perAccount };
}

export async function scrapeFromApify(ctx: RunContext): Promise<ScrapeResult> {
    const client = new ApifyClient({ token: getSecret('APIFY_TOKEN') });
    if (ctx.config.scrape.urls.length) return scrapeUrls(ctx, client, ctx.config.scrape.urls);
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
    return { videos, perAccount };
}

export async function scrapeFromFixtures(ctx: RunContext, path: string): Promise<ScrapeResult> {
    const videos = JSON.parse(await readFile(resolve(path), 'utf8')) as Video[];
    const wanted = new Set(ctx.config.accounts.map((a) => `${a.platform}:${a.handle.toLowerCase()}`));
    const kept = videos.filter((v) => wanted.has(`${v.platform}:${v.handle.toLowerCase()}`));
    const perAccount = ctx.config.accounts.map((a) => ({
        platform: a.platform,
        handle: a.handle,
        count: kept.filter((v) => v.platform === a.platform && v.handle.toLowerCase() === a.handle.toLowerCase()).length,
    }));
    return { videos: kept, perAccount };
}

/** Stage 1: scrape each configured account and write scrape/videos.json (normalized Video[]). */
export async function scrapeStage(ctx: RunContext): Promise<ScrapeResult> {
    const fixtures = ctx.config.scrape.fixtures;
    const result = fixtures ? await scrapeFromFixtures(ctx, fixtures) : await scrapeFromApify(ctx);
    const dedup = [...new Map(result.videos.map((v) => [v.id, v])).values()];
    await writeJson(ctx, 'scrape/videos.json', dedup);
    await writeJson(ctx, 'scrape/summary.json', { source: fixtures ? `fixtures:${fixtures}` : 'apify', perAccount: result.perAccount, total: dedup.length });
    ctx.log.info(`Scraped ${dedup.length} videos`, { source: fixtures ? 'fixtures' : 'apify' });
    if (dedup.length === 0) throw new Error('No videos scraped. Check account handles and scrape/summary.json.');
    return { ...result, videos: dedup };
}
