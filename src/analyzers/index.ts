import type { Config } from '../config.js';
import { claudeFramesAnalyzer } from './claude-frames.js';
import { stubAnalyzer } from './stub.js';
import { twelveLabsAnalyzer } from './twelvelabs.js';
import type { Analyzer, AnalyzerInput } from './types.js';

export const ANALYZERS: Record<string, Analyzer> = {
    'claude-frames': claudeFramesAnalyzer,
    twelvelabs: twelveLabsAnalyzer,
    stub: stubAnalyzer,
};

/**
 * Picks the analyzer. "auto" prefers twelvelabs (it hears the audio), then claude-frames, then stub, based on which keys
 * exist and whether the video downloaded. An explicitly chosen analyzer that cannot run is an error.
 */
export function pickAnalyzer(choice: Config['analyzer'], input: AnalyzerInput): Analyzer {
    if (choice !== 'auto') {
        const analyzer = ANALYZERS[choice] as Analyzer;
        if (!analyzer.available(input)) {
            throw new Error(`Analyzer "${choice}" cannot run for ${input.ranked.video.id} (missing API key or video download).`);
        }
        return analyzer;
    }
    return [twelveLabsAnalyzer, claudeFramesAnalyzer].find((a) => a.available(input)) ?? stubAnalyzer;
}

export { renderBreakdownMarkdown } from './markdown.js';
export type { Analyzer, AnalyzerInput, AnalyzerResult } from './types.js';
export { stubAnalyzer };
