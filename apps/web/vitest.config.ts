import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.join(import.meta.dirname, 'src') } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testing-setup.ts'],
    // The tests derive real keys, which is slow on purpose. A busy computer must not fail them.
    testTimeout: 40_000,
    maxWorkers: 5,
  },
});
