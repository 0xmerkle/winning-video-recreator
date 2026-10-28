import { probe } from '../lib/ffmpeg.js';
import { detectCuts } from './frames.js';
import { parseTranscriptLines } from './transcript-lines.js';
import type { Breakdown, BreakdownShot } from './schema.js';
import type { Analyzer } from './types.js';

/**
 * stub: no AI. Builds a structurally valid breakdown from metadata, the subtitle transcript and real
 * ffmpeg cut detection (when the video was downloaded). Lets the whole pipeline run without keys.
 * Every descriptive field says it is a placeholder.
 */
export const stubAnalyzer: Analyzer = {
    name: 'stub',
    available: () => true,
    async analyze(_ctx, input) {
        const v = input.ranked.video;
        let duration = v.durationSeconds ?? 15;
        let cuts: number[] = [];
        const detected = Boolean(input.videoPath);
        if (input.videoPath) {
            duration = (await probe(input.videoPath)).durationSeconds || duration;
            cuts = await detectCuts(input.videoPath);
        } else {
            for (let t = 2.5; t < duration - 1; t += 2.5) cuts.push(t);
        }
        const bounds = [0, ...cuts.filter((t) => t < duration - 0.3), duration];
        const lines = parseTranscriptLines(input.transcript ?? '');
        const lineAt = (a: number, b: number) =>
            lines
                .filter((l) => l.seconds >= a && l.seconds < b)
                .map((l) => l.text)
                .join(' ');
        const firstLine = lines[0]?.text ?? '';
        const captionHook = v.caption.split('\n')[0]?.trim() ?? '';
        const placeholder = '(stub: not analyzed)';

        const shots: BreakdownShot[] = bounds.slice(0, -1).map((start, i) => ({
            index: i + 1,
            startSeconds: Number(start.toFixed(2)),
            endSeconds: Number((bounds[i + 1] as number).toFixed(2)),
            framing: i === 0 ? 'medium close-up' : 'medium',
            cameraAngle: 'eye level, phone held by presenter',
            cameraMovement: 'handheld',
            lens: 'normal phone lens (assumed)',
            cameraOperator: 'presenter at arm length (assumed)',
            cameraHeight: 'eye level (assumed)',
            gaze: 'into the lens (assumed)',
            performance: 'natural (assumed)',
            setting: placeholder,
            subject: i === 0 ? 'presenter facing camera' : placeholder,
            action: lineAt(start, bounds[i + 1] as number) || placeholder,
            onScreenText: i === 0 ? captionHook : '',
            textStyle: i === 0 ? 'native TikTok white text with black outline, upper third' : '',
            transitionIn: i === 0 ? 'opens cold' : 'hard cut',
            lighting: 'natural',
        }));
        const hookEnd = Math.min(3, (bounds[1] as number) ?? 3);
        const breakdown: Breakdown = {
            durationSeconds: Number(duration.toFixed(2)),
            summary: `Stub breakdown of a ${duration.toFixed(0)}s ${v.platform} video from @${v.handle}. Caption: "${captionHook}". Set TWELVELABS_API_KEY or OPENROUTER_API_KEY for a real analysis.`,
            format: 'unknown (stub)',
            hook: {
                startSeconds: 0,
                endSeconds: Number(hookEnd.toFixed(2)),
                spokenLine: firstLine,
                onScreenText: captionHook,
                visual: placeholder,
                pattern: 'unknown (stub)',
                whyItStopsTheScroll: placeholder,
            },
            beats: [
                { startSeconds: 0, endSeconds: hookEnd, label: 'hook', description: placeholder, spokenLine: firstLine, onScreenText: captionHook },
                { startSeconds: hookEnd, endSeconds: duration * 0.8, label: 'demo', description: placeholder, spokenLine: lineAt(hookEnd, duration * 0.8), onScreenText: '' },
                { startSeconds: duration * 0.8, endSeconds: duration, label: 'CTA', description: placeholder, spokenLine: lineAt(duration * 0.8, duration + 1), onScreenText: '' },
            ],
            shots,
            pacing: {
                shotCount: shots.length,
                averageShotSeconds: Number((duration / Math.max(1, shots.length)).toFixed(2)),
                description: detected
                    ? cuts.length
                        ? `${shots.length} shots from ffmpeg scene-change detection`
                        : 'no scene changes detected: one continuous take'
                    : 'video not downloaded; assumed 2.5s shots',
            },
            audio: { voiceType: input.transcript ? 'talking to camera / voiceover' : 'unknown', voiceStyle: placeholder, music: v.music ?? '', soundEffects: '' },
            visualLook: { style: 'UGC phone footage (assumed)', colorAndLight: placeholder, captionsStyle: 'native TikTok text (assumed)', realism: 'phone footage, natural light (assumed)' },
            presenter: { present: true, archetype: 'relatable presenter talking to camera (assumed)' },
            product: { whatIsPromoted: v.caption.slice(0, 120), howItIsShown: placeholder, firstAppearanceSeconds: 0 },
            cta: { text: '', placement: 'end', type: v.hasShopProduct ? 'TikTok Shop orange cart' : 'soft/implicit' },
            whyItWorks: [
                `Outlier: ${input.ranked.signals.outlierScore.toFixed(2)}x the account's median views.`,
                `Like:comment ${input.ranked.signals.likeCommentRatio.toFixed(1)}, share:comment ${input.ranked.signals.shareCommentRatio?.toFixed(2) ?? 'n/a'}.`,
            ],
            reusablePattern: 'unknown (stub)',
        };
        return { breakdown, model: null, notes: ['stub analyzer: structure only, no AI'] };
    },
};
