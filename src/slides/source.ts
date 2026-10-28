/**
 * A slideshow that's already working, used as the format to copy. Scrape Creators gives the post's stats and every
 * slide image (GET /v2/tiktok/video, aweme_detail.image_post_info.images). Claude reads the slides and describes the
 * format: mode, hook, structure, text style and look. The slides are only analysed; they never go to an image model
 * (same rule as source videos), and they stay in the gitignored run folder.
 */
import { join } from 'node:path';

import { z } from 'zod';

import { claudeStructured, type ContentPart } from '../lib/claude.js';
import { downloadFile } from '../lib/http.js';
import type { RunContext } from '../run.js';
import type { ScrapeCreatorsClient } from '../sources/scrapecreators.js';
import { jpegPart } from './vision.js';

export interface SourceSlideshow {
    url: string;
    id: string;
    handle: string;
    caption: string;
    views: number;
    likes: number;
    saves: number;
    shares: number;
    followers: number | null;
    posted: string | null;
    images: string[];
}

type Json = Record<string, unknown>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Reads a TikTok photo post from a /v2/tiktok/video reply. Null when the post isn't a slideshow. */
export function slideshowFromScrape(data: Json, url: string): SourceSlideshow | null {
    const a = (data.aweme_detail ?? {}) as Json;
    const images = ((a.image_post_info as Json | undefined)?.images as Json[] | undefined) ?? [];
    const urls = images
        .map((im) => ((im.display_image as Json | undefined)?.url_list as string[] | undefined) ?? [])
        // Prefer the JPEG rendition: every tool downstream reads it.
        .map((list) => list.find((u) => /\.jpe?g\?/.test(u)) ?? list[0])
        .filter((u): u is string => Boolean(u));
    if (!urls.length) return null;
    const st = (a.statistics ?? {}) as Json;
    const author = (a.author ?? {}) as Json;
    const created = num(a.create_time);
    return {
        url, id: String(a.aweme_id ?? ''), handle: String(author.unique_id ?? ''), caption: String(a.desc ?? ''),
        views: num(st.play_count), likes: num(st.digg_count), saves: num(st.collect_count), shares: num(st.share_count),
        followers: num(author.follower_count) || null, posted: created ? new Date(created * 1000).toISOString().slice(0, 10) : null,
        images: urls,
    };
}

export async function fetchSlideshow(sc: ScrapeCreatorsClient, url: string): Promise<SourceSlideshow> {
    const s = slideshowFromScrape(await sc.get('/v2/tiktok/video', { url }), url);
    if (!s) throw new Error(`Not a TikTok slideshow (no photo slides): ${url}`);
    return s;
}

/** Saves the source's slides for analysis only (runs/ is gitignored). */
export async function downloadSlides(s: SourceSlideshow, dir: string): Promise<string[]> {
    const files: string[] = [];
    for (const [i, u] of s.images.slice(0, 12).entries()) {
        const f = join(dir, `source-${String(i + 1).padStart(2, '0')}.jpg`);
        await downloadFile(u, f, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.tiktok.com/' } });
        files.push(f);
    }
    return files;
}

export const SlideFormatSchema = z.object({
    mode: z.enum(['photo', 'character', 'app-list', 'text-only', 'other']).describe('photo: real-life photos; character: a cartoon or illustrated character; app-list: apps with their icons; text-only: text on a plain background'),
    hookPattern: z.string().describe('The hook pattern in a few words, e.g. "ranking X so you don\'t have to", "5 tips for…", "POV:"'),
    hookText: z.string().describe("Slide 1's text, verbatim"),
    textStyle: z.enum(['outline', 'box', 'plain', 'other']).describe('outline: white with a black outline; box: text on solid rounded boxes; plain: plain text with at most a soft shadow'),
    textNotes: z.string().describe('Text size, position on the slide, how much text per slide, colour, any labels or numbering'),
    look: z.string().describe('What the images look like across the set: subject, setting, light, camera angle, colour, illustration style'),
    slides: z.array(
        z.object({
            index: z.number().int(),
            role: z.enum(['hook', 'body', 'close']),
            shows: z.string().describe('What the image shows'),
            text: z.string().describe('All text on the slide, verbatim'),
            placement: z.string().describe('Where the text sits: top / middle / bottom, left / centre'),
        }),
    ),
    productIntegration: z.string().describe('How an app or product appears, if at all (icon, screenshot, named in text), and how salesy it feels'),
    whyItWorks: z.string().describe('Why this post gets views and saves: hook, payoff, save-worthiness, relatability'),
});
export type SlideFormat = z.infer<typeof SlideFormatSchema>;

export async function analyzeSlideshow(ctx: RunContext, s: SourceSlideshow, files: string[]): Promise<{ format: SlideFormat; model: string }> {
    const content: ContentPart[] = [
        {
            type: 'text',
            text: `A TikTok photo slideshow that is doing well: ${s.views.toLocaleString('en-US')} views, ${s.saves.toLocaleString('en-US')} saves, ${s.likes.toLocaleString('en-US')} likes${s.followers ? `, from an account with ${s.followers.toLocaleString('en-US')} followers` : ''}. Caption: "${s.caption.slice(0, 300)}". Its ${files.length} slides follow in order. Describe its format precisely so we can make a new slideshow in the same format for a different product. Quote text verbatim.`,
        },
    ];
    for (const [i, f] of files.entries()) content.push({ type: 'text', text: `Slide ${i + 1}:` }, await jpegPart(f, 540));
    const { data, model } = await claudeStructured(ctx, { system: 'You analyse short-form social content formats precisely and concretely.', content, schema: SlideFormatSchema, label: 'slides source format', maxTokens: 6000 });
    return { format: data, model };
}

export function renderSourceMarkdown(s: SourceSlideshow, f: SlideFormat): string {
    return `# Source slideshow: @${s.handle}

${s.url}
${s.views.toLocaleString('en-US')} views · ${s.saves.toLocaleString('en-US')} saves · ${s.likes.toLocaleString('en-US')} likes${s.followers ? ` · ${s.followers.toLocaleString('en-US')} followers` : ''}${s.posted ? ` · posted ${s.posted}` : ''}

- Mode: ${f.mode}
- Hook: ${f.hookPattern} ("${f.hookText}")
- Text: ${f.textStyle}. ${f.textNotes}
- Look: ${f.look}
- Product: ${f.productIntegration}
- Why it works: ${f.whyItWorks}

${f.slides.map((x) => `${x.index}. (${x.role}) "${x.text}" [${x.placement}]: ${x.shows}`).join('\n')}
`;
}
