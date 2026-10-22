/** Reads "[mm:ss.s] text" transcript lines (the format vttToTranscript writes). */
export function parseTranscriptLines(transcript: string): { seconds: number; text: string }[] {
    return transcript
        .split('\n')
        .map((line) => line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/))
        .filter((m): m is RegExpMatchArray => m !== null)
        .map((m) => ({ seconds: Number(m[1]) * 60 + Number(m[2]), text: m[3] ?? '' }));
}
