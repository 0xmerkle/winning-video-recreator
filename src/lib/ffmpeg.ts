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
