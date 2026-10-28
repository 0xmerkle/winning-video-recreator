import { defineConfig } from 'vitest/config';

// Several tests run real ffmpeg encodes; on a busy machine one can take well over vitest's 5s default.
export default defineConfig({ test: { testTimeout: 60_000 } });
