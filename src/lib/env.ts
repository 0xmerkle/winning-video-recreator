import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads `.env.local` into process.env (if it exists) using Node's built-in loader.
 * Never prints values. Existing env vars win.
 */
export function loadEnv(cwd = process.cwd()): void {
    const path = resolve(cwd, '.env.local');
    if (!existsSync(path)) return;
    const before = { ...process.env };
    process.loadEnvFile(path);
    for (const [key, value] of Object.entries(before)) process.env[key] = value;
}

export function getSecret(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`Missing required environment variable: ${name} (set it in .env.local)`);
    return value;
}

export function hasSecret(name: string): boolean {
    return Boolean(process.env[name]);
}

export function hasHiggsfieldKey(): boolean {
    return hasSecret('HF_API_KEY');
}

/** The key the configured render provider needs. */
export function renderKeyName(provider: 'higgsfield' | 'sume'): string {
    return provider === 'sume' ? 'SUME_API_KEY' : 'HF_API_KEY';
}
