import { existsSync } from 'node:fs';

import { apifyAuthHeaders, downloadFile, fetchText } from '../lib/http.js';
import { probe } from '../lib/ffmpeg.js';
import { readJson, type RunContext, runPath, safeId, writeJson, writeText } from '../run.js';
import type { RankedVideo } from '../types.js';
import { vttToTranscript } from '../analyzers/transcript.js';

/** TikTok's CDN refuses bare requests; a browser user agent and a TikTok referer get the file (Scrape Creators links). */
export function cdnHeaders(url: string): Record<string, string> {
    const host = new URL(url).hostname;
    if (!/tiktokcdn|tiktokv|byteoversea|cdninstagram|fbcdn/.test(host)) return {};
    return { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', Referer: host.includes('tiktok') ? 'https://www.tiktok.com/' : 'https://www.instagram.com/' };
}

export interface DownloadRecord {
    id: string;
    path: string | null;
    transcriptPath: string | null;
    bytes?: number;
    durationSeconds?: number;
    error?: string;
}

/**
 * Stage 3: download the top-N source videos (and subtitles) into runs/<id>/download/.
 * These files are for analysis only. They are gitignored and never used in rendered output.
 */
export async function downloadStage(ctx: RunContext): Promise<DownloadRecord[]> {
    const selected = await readJson<RankedVideo[]>(ctx, 'rank/selected.json');
    const records: DownloadRecord[] = [];
    for (const { video } of selected) {
        const base = `download/${safeId(video.id)}`;
        const path = runPath(ctx, `${base}.mp4`);
        const record: DownloadRecord = { id: video.id, path: null, transcriptPath: null };
        try {
            if (!existsSync(path)) {
                if (!video.videoUrl) throw new Error('no video url');
                const { bytes } = await downloadFile(video.videoUrl, path, { headers: { ...cdnHeaders(video.videoUrl), ...apifyAuthHeaders(video.videoUrl) } });
                record.bytes = bytes;
            }
            record.path = path;
            record.durationSeconds = (await probe(path)).durationSeconds;
            ctx.log.info(`Downloaded ${video.id}`, { seconds: record.durationSeconds });
        } catch (error) {
            record.error = String(error);
            ctx.log.warn(`Download failed for ${video.id}; analysis will fall back to metadata`, { error: record.error });
        }

        // Transcript: inline transcript from the scraper, else first subtitle track.
        try {
            let transcript = video.transcript;
            const sub = video.subtitleUrls[0];
            if (!transcript && sub) transcript = vttToTranscript(await fetchText(sub.url, apifyAuthHeaders(sub.url)));
            if (transcript) record.transcriptPath = await writeText(ctx, `${base}.transcript.txt`, transcript);
        } catch (error) {
            ctx.log.warn(`Subtitle fetch failed for ${video.id}`, { error: String(error) });
        }
        records.push(record);
    }
    await writeJson(ctx, 'download/manifest.json', records);
    return records;
}
