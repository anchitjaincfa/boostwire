import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * Separate from vitest.config.ts on purpose: the seeder talks to a real database, so it must never
 * be picked up by `npm test`.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['scripts/seed.run.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    retry: 0,
  },
});
