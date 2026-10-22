import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { parseConfig } from '../src/config.js';
import { claudeStructured } from '../src/lib/claude.js';
import { silentLogger } from '../src/lib/log.js';
import { createRun, readCosts } from '../src/run.js';

afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
});

describe('claudeStructured via OpenRouter', () => {
    it('sends a strict json_schema request with image parts and parses the reply', async () => {
        process.env.OPENROUTER_API_KEY = 'test-key';
        const calls: { url: string; init: RequestInit }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            return new Response(JSON.stringify({ model: 'anthropic/claude-opus-5.5', choices: [{ finish_reason: 'stop', message: { content: '{"pattern":"POV hook","count":3}' } }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.0123 } }), { status: 200 });
        });
        const config = parseConfig({ name: 'or', accounts: [{ platform: 'tiktok', handle: 'a' }], product: { name: 'P', description: 'd', keyBenefits: ['b'], cta: 'c' } });
        const ctx = await createRun(config, { root: await mkdtemp(join(tmpdir(), 'wvr-or-')), log: silentLogger });

        const schema = z.object({ pattern: z.string(), count: z.number().int() });
        const { data, model } = await claudeStructured(ctx, { system: 'sys', content: [{ type: 'text', text: 't=0s' }, { type: 'image', mediaType: 'image/jpeg', base64: 'AAAA' }], schema, label: 'test' });

        expect(data).toEqual({ pattern: 'POV hook', count: 3 });
        expect(model).toBe('anthropic/claude-opus-5.5');
        expect(calls[0]?.url).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
        const body = JSON.parse(String(calls[0]?.init.body));
        expect(body.model).toBe('anthropic/claude-opus-5.5');
        expect(body.reasoning).toEqual({ effort: 'high' });
        expect(body.messages[1].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } });
        const sent = body.response_format.json_schema.schema;
        expect(sent.$schema).toBeUndefined();
        expect(sent.properties.pattern).toEqual({ type: 'string' });
        expect(sent.properties.count.maximum).toBeUndefined();
        expect(sent.additionalProperties).toBe(false);
        expect((await readCosts(ctx)).find((c) => c.service === 'openrouter')?.usd).toBe(0.0123);
    });
});
