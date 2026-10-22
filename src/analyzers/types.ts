import type { RunContext } from '../run.js';
import type { RankedVideo } from '../types.js';
import type { Breakdown } from './schema.js';

export interface AnalyzerInput {
    ranked: RankedVideo;
    /** Local MP4, or null if the download failed. */
    videoPath: string | null;
    transcript: string | null;
    /** Folder for this video's artifacts (frames etc.). */
    workDir: string;
}

export interface AnalyzerResult {
    breakdown: Breakdown;
    model: string | null;
    notes?: string[];
}

/** Every analyzer returns the same Breakdown schema, so recreate/render never care which one ran. */
export interface Analyzer {
    name: string;
    /** True if this analyzer can run with the current env and input. */
    available(input: AnalyzerInput): boolean;
    analyze(ctx: RunContext, input: AnalyzerInput): Promise<AnalyzerResult>;
}
