// Adapted from recreate-ads-with-apify/meta-ad-competitor-analysis/src/json.ts:
// tolerant JSON extraction for model outputs that are not schema-constrained (e.g. TwelveLabs free-form answers).
import { jsonrepair } from 'jsonrepair';

export function extractJsonObject<T>(value: unknown): T {
    if (typeof value === 'object' && value !== null) return value as T;
    if (typeof value !== 'string') throw new Error('Model output was not a JSON object or string.');
    const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const text = fenced?.[1] ?? value.slice(value.indexOf('{'), value.lastIndexOf('}') + 1);
    if (!text) throw new Error('Model output did not contain a JSON object.');
    try {
        return JSON.parse(text) as T;
    } catch {
        return JSON.parse(jsonrepair(text)) as T;
    }
}
