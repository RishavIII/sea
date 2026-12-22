import { defineConfig } from 'vitest/config';

// Some tests play through hours of sailing
export default defineConfig({ test: { testTimeout: 120_000 } });
