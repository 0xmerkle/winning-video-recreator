import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { runWatchlist } from '../src/pipeline.js';

describe('runWatchlist', () => {
    it('skips configs the total cap cannot cover, reports bad configs, and starts no runs for them', async () => {
        const runsRoot = await mkdtemp(join(tmpdir(), 'wvr-watch-runs-'));
        const stateRoot = await mkdtemp(join(tmpdir(), 'wvr-watch-state-'));
        const loadConfig = async (path: string) => {
            if (path === 'broken.json') throw new Error('Invalid config');
            return parseConfig({ name: path, accounts: [{ platform: 'tiktok', handle: 'a' }], product: { name: 'P', description: 'd' }, topN: 2 });
        };
        // topN 2 holds back $0.75 for scraping and analysis, so a $0.50 cap can't start any run.
        const md = await runWatchlist({ maxUsdTotal: 0.5, configs: ['broken.json', 'ok.json'] }, { loadConfig, log: silentLogger, runsRoot, stateRoot });

        expect(md).toContain('invalid config');
        expect(md).toContain('skipped: $0.00 of the $0.5 cap already spent');
        expect(await readdir(runsRoot)).toEqual([]);
        expect((await readdir(join(stateRoot, 'watch'))).length).toBe(1);
    });
});
