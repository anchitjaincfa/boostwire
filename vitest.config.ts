import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
      // `server-only` is a build-time guard Next resolves for itself. Under vitest's plain node
      // resolution it does not exist, so any module carrying the guard fails to load. Stub it:
      // the guard's purpose is to fail a CLIENT bundle, which a node test never produces.
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Engine code must be deterministic; a flaky rights engine is worse than no rights engine.
    retry: 0,
  },
});
