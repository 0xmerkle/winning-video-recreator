/**
 * Headless Chrome over the DevTools protocol (Node's built-in WebSocket, no puppeteer). Used to lay out slide text
 * with real browser typography and screenshot it at an exact size. Chrome's own --screenshot can't report the
 * measured layout back, and --dump-dom hangs, so we drive one page directly.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sleep } from '../lib/concurrency.js';

export interface ChromePage {
    /** Loads a page at width x height (CSS px = image px) and evaluates `expression` once it's loaded; returns its value. */
    load(url: string, width: number, height: number, expression?: string): Promise<unknown>;
    screenshot(path: string): Promise<void>;
}

export function chromeAvailable(chromePath: string): boolean {
    return existsSync(chromePath);
}

export async function withChrome<T>(chromePath: string, fn: (page: ChromePage) => Promise<T>): Promise<T> {
    if (!chromeAvailable(chromePath)) throw new Error(`Chrome not found at ${chromePath} (set slides.chromePath)`);
    const profile = await mkdtemp(join(tmpdir(), 'wvr-chrome-'));
    const proc: ChildProcess = spawn(
        chromePath,
        ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--force-device-scale-factor=1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
        { stdio: 'ignore' },
    );
    try {
        const port = await devtoolsPort(profile);
        const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
        const target = targets.find((t) => t.type === 'page');
        if (!target) throw new Error('Chrome opened no page');
        const cdp = await connect(target.webSocketDebuggerUrl);
        try {
            await cdp.send('Page.enable');
            await cdp.send('Runtime.enable');
            const page: ChromePage = {
                async load(url, width, height, expression) {
                    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
                    const loaded = cdp.once('Page.loadEventFired');
                    await cdp.send('Page.navigate', { url });
                    await loaded;
                    if (!expression) return undefined;
                    const r = (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
                    if (r.exceptionDetails) throw new Error(`Slide script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
                    return r.result?.value;
                },
                async screenshot(path) {
                    const r = (await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })) as { data: string };
                    await writeFile(path, Buffer.from(r.data, 'base64'));
                },
            };
            return await fn(page);
        } finally {
            cdp.close();
        }
    } finally {
        proc.kill('SIGKILL');
        await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    }
}

async function devtoolsPort(profile: string): Promise<number> {
    const file = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 150; i++) {
        if (existsSync(file)) {
            const port = Number((await readFile(file, 'utf8')).split('\n')[0]);
            if (port) return port;
        }
        await sleep(100);
    }
    throw new Error('Chrome did not start its DevTools port within 15s');
}

interface Cdp {
    send(method: string, params?: Record<string, unknown>): Promise<unknown>;
    once(event: string): Promise<unknown>;
    close(): void;
}

async function connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', () => reject(new Error('Could not connect to Chrome')), { once: true });
    });
    let id = 0;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    const waiters = new Map<string, ((v: unknown) => void)[]>();
    ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown };
        if (msg.id !== undefined) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p?.reject(new Error(`Chrome: ${msg.error.message}`));
            else p?.resolve(msg.result);
        } else if (msg.method) {
            for (const w of waiters.get(msg.method) ?? []) w(msg.params);
            waiters.delete(msg.method);
        }
    });
    const timeout = <T>(p: Promise<T>, what: string) =>
        Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Chrome timed out on ${what}`)), 60_000))]);
    return {
        send: (method, params = {}) =>
            timeout(
                new Promise((resolve, reject) => {
                    const n = ++id;
                    pending.set(n, { resolve, reject });
                    ws.send(JSON.stringify({ id: n, method, params }));
                }),
                method,
            ),
        once: (event) => timeout(new Promise((resolve) => waiters.set(event, [...(waiters.get(event) ?? []), resolve])), event),
        close: () => ws.close(),
    };
}
