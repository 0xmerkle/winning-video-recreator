import { z } from 'zod';

import { addCost, type RunContext } from '../run.js';
import { backoffMs, sleep } from './concurrency.js';
import { getSecret } from './env.js';

/**
 * Claude calls go through OpenRouter's OpenAI-compatible chat completions endpoint
 * (https://openrouter.ai/docs/api-reference/chat-completion), keyed by OPENROUTER_API_KEY.
 */
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/** USD per million tokens (input, output), from openrouter.ai/api/v1/models (2026-10-21). Fallback when the response has no usage.cost. */
const PRICING: Record<string, [number, number]> = {
    'anthropic/claude-opus-5.5': [4, 20],
    'anthropic/claude-sonnet-5.5': [2, 10],
    'anthropic/claude-haiku-5.5': [0.1, 0.5],
    'anthropic/claude-fable-5.1': [10, 50],
};

export type ContentPart = { type: 'text'; text: string } | { type: 'image'; mediaType: 'image/jpeg' | 'image/png'; base64: string };

export interface StructuredCallOptions<S extends z.ZodType> {
    system: string;
    content: ContentPart[];
    schema: S;
    label: string;
    maxTokens?: number;
}

export class ClaudeRefusalError extends Error {}

interface ChatCompletion {
    model: string;
    choices: { finish_reason: string | null; native_finish_reason?: string | null; message: { content: string | null; refusal?: string | null } }[];
    usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
}

/** Keywords Anthropic's strict structured outputs reject. Zod still enforces them when the reply is validated. */
const UNSUPPORTED_SCHEMA_KEYS = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format']);

function strictSchema(node: unknown): unknown {
    if (Array.isArray(node)) return node.map(strictSchema);
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(
        Object.entries(node)
            .filter(([k]) => !UNSUPPORTED_SCHEMA_KEYS.has(k))
            // Under "properties", keys are field names (e.g. a field called "pattern"), not keywords.
            .map(([k, v]) => [k, k === 'properties' && v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([f, s]) => [f, strictSchema(s)])) : strictSchema(v)]),
    );
}

const toOpenAiPart = (p: ContentPart) =>
    p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.base64}` } };

async function postWithRetry(body: unknown, retries = 3): Promise<ChatCompletion> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await fetch(OPENROUTER_URL, {
                method: 'POST',
                headers: { Authorization: `Bearer ${getSecret('OPENROUTER_API_KEY')}`, 'Content-Type': 'application/json', 'X-Title': 'winning-video-recreator' },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10 * 60_000),
            });
            if (!res.ok) {
                const err = new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 500)}`);
                if (res.status !== 429 && res.status < 500) throw Object.assign(err, { permanent: true });
                throw err;
            }
            return (await res.json()) as ChatCompletion;
        } catch (error) {
            lastError = error;
            if ((error as { permanent?: boolean }).permanent || attempt === retries) break;
            await sleep(backoffMs(attempt));
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * One structured-output call to Claude via OpenRouter: reasoning at the configured effort, JSON constrained
 * to a Zod schema (strict json_schema response format), then validated with the same schema.
 */
export async function claudeStructured<S extends z.ZodType>(ctx: RunContext, opts: StructuredCallOptions<S>): Promise<{ data: z.infer<S>; model: string }> {
    const { model, effort } = ctx.config.claude;
    const response = await postWithRetry({
        model,
        max_tokens: opts.maxTokens ?? 16000,
        // OpenRouter's effort scale tops out at xhigh.
        reasoning: { effort: effort === 'max' ? 'xhigh' : effort },
        response_format: { type: 'json_schema', json_schema: { name: 'output', strict: true, schema: strictSchema(z.toJSONSchema(opts.schema)) } },
        messages: [
            { role: 'system', content: opts.system },
            { role: 'user', content: opts.content.map(toOpenAiPart) },
        ],
    });

    const usage = response.usage;
    const [inPrice, outPrice] = PRICING[response.model] ?? PRICING[model] ?? [4, 20];
    const usd = usage?.cost ?? (usage ? (usage.prompt_tokens * inPrice + usage.completion_tokens * outPrice) / 1e6 : 0);
    await addCost(ctx, { service: 'openrouter', item: `${opts.label} (${response.model})`, usd, estimated: usage?.cost === undefined });

    const choice = response.choices[0];
    if (!choice) throw new Error(`OpenRouter returned no choices for ${opts.label}.`);
    if (choice.message.refusal || choice.native_finish_reason === 'refusal' || choice.finish_reason === 'content_filter') {
        throw new ClaudeRefusalError(`Claude declined ${opts.label}: ${choice.message.refusal ?? 'no explanation'}`);
    }
    if (choice.finish_reason === 'length') throw new Error(`Claude hit max_tokens on ${opts.label}; raise maxTokens.`);
    if (!choice.message.content) throw new Error(`Claude returned no content for ${opts.label}.`);
    const parsed = opts.schema.safeParse(JSON.parse(choice.message.content));
    if (!parsed.success) throw new Error(`Claude output for ${opts.label} failed schema validation: ${parsed.error.message.slice(0, 500)}`);
    return { data: parsed.data, model: response.model };
}
