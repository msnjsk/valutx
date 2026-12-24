import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.test.ts'] } },
      { test: { name: 'integration', include: ['test/**/*.test.ts'], testTimeout: 20_000 } },
      { test: { name: 'load', include: ['test/load.ts'] } },
    ],
  },
});
