import { spawn } from 'node:child_process';

export interface ExecResult {
    code: number;
    stdout: string;
    stderr: string;
}

export function exec(cmd: string, args: string[], opts: { allowFail?: boolean } = {}): Promise<ExecResult> {
    return new Promise((resolvePromise, reject) => {
        const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => (stdout += d));
        child.stderr.on('data', (d) => (stderr += d));
        child.on('error', reject);
        child.on('close', (code) => {
            const result = { code: code ?? -1, stdout, stderr };
            if (code !== 0 && !opts.allowFail) {
                reject(new Error(`${cmd} exited with ${code}: ${stderr.split('\n').slice(-8).join('\n')}`));
            } else resolvePromise(result);
        });
    });
}

export const ffmpeg = (args: string[], opts?: { allowFail?: boolean }) => exec('ffmpeg', ['-hide_banner', '-y', ...args], opts);

export interface ProbeInfo {
    durationSeconds: number;
    width: number | null;
    height: number | null;
    hasAudio: boolean;
}

export async function probe(path: string): Promise<ProbeInfo> {
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]);
    const info = JSON.parse(stdout) as {
        format?: { duration?: string };
        streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
    };
    const video = info.streams?.find((s) => s.codec_type === 'video');
    return {
        durationSeconds: Number(info.format?.duration ?? video?.duration ?? 0),
        width: video?.width ?? null,
        height: video?.height ?? null,
        hasAudio: Boolean(info.streams?.some((s) => s.codec_type === 'audio')),
    };
}

export async function assertFfmpeg(): Promise<void> {
    try {
        await exec('ffmpeg', ['-version']);
        await exec('ffprobe', ['-version']);
    } catch {
        throw new Error('ffmpeg/ffprobe not found on PATH. Install ffmpeg (brew install ffmpeg).');
    }
}

/** Mean loudness (dB) of `seconds` of audio starting at `from`; -91 for digital silence, null if unreadable. */
export async function meanVolumeDb(path: string, from: number, seconds: number): Promise<number | null> {
    const { stderr } = await ffmpeg(['-ss', Math.max(0, from).toFixed(3), '-t', seconds.toFixed(3), '-i', path, '-af', 'volumedetect', '-f', 'null', '-'], { allowFail: true });
    const m = stderr.match(/mean_volume: (-?[0-9.]+|-inf) dB/);
    if (!m) return null;
    return m[1] === '-inf' ? -91 : Number(m[1]);
}

/** Louder than this at a trim point means something is still being said or played. */
export const LOUD_DB = -30;

/**
 * How long to keep a generated clip so a line isn't cut mid-word. Models round durations up (Wan: 2.5s planned,
 * 3.0s generated), and trimming back to the plan can land mid-sentence. When the sound is still going at the
 * planned point, keep the clip until the next short pause, or to its end, at most `maxExtend` seconds longer.
 */
export async function soundSafeSeconds(clip: string, planned: number, maxExtend = 1.5): Promise<number> {
    const info = await probe(clip);
    if (!info.hasAudio || info.durationSeconds <= planned + 0.1) return planned;
    const level = await meanVolumeDb(clip, planned - 0.15, 0.3);
    if (level === null || level <= LOUD_DB) return planned;
    const limit = Math.min(info.durationSeconds, planned + maxExtend);
    const { stderr } = await ffmpeg(['-ss', planned.toFixed(3), '-t', (limit - planned).toFixed(3), '-i', clip, '-af', 'silencedetect=n=-32dB:d=0.12', '-vn', '-f', 'null', '-'], { allowFail: true });
    const pause = stderr.match(/silence_start: ?([0-9.]+)/);
    return Number((pause ? Math.min(limit, planned + Number(pause[1]) + 0.05) : limit).toFixed(2));
}
