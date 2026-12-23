import { defineConfig } from 'vitest/config';

// Argon2id and the exhaustive tampering tests are slow on a busy or old computer.
export default defineConfig({ test: { testTimeout: 60_000 } });
