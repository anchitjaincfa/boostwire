/**
 * The seed entry point.
 *
 * Run through vitest deliberately. `lib/seed/**` imports via the `@/` path alias, which Next and
 * vitest both resolve but bare `node --experimental-strip-types` does not — and duplicating the
 * module graph with relative imports, or hand-rolling a Node resolver hook, would be more moving
 * parts than this. vitest already has the alias configured, so this reuses it.
 *
 * It lives OUTSIDE tests/ and has its own config, so `npm test` never touches a database.
 */
import { it, expect } from 'vitest';
import { seedDatabase } from '@/lib/seed/insert';

// Vitest 5 removed `it(name, fn, options)`. Options are the SECOND argument now.
it(
  'seeds the demo corpus',
  { timeout: 180_000 },
  async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
    const demoNow = process.env.DEMO_NOW ?? new Date().toISOString();
    const seed = Number(process.env.SEED ?? 20260904);

    // eslint-disable-next-line no-console
    console.log(`seeding corpus at demoNow=${demoNow} seed=${seed}`);
    const corpus = await seedDatabase(demoNow, seed);

    // eslint-disable-next-line no-console
    console.log(
      `seeded: ${corpus.brands.length} brands, ${corpus.creators.length} creators, ` +
        `${corpus.licensedAssets.length} assets, ${corpus.incidents.length} incidents, ` +
        `${corpus.observedAds.length} observed ads`,
    );
    expect(corpus.creators.length).toBeGreaterThan(0);
    expect(corpus.licensedAssets.length).toBeGreaterThan(0);
  },
);
