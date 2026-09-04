/**
 * Seeds the demo corpus. Runs on a CI runner or locally against DATABASE_URL.
 *
 * The corpus is DETERMINISTIC: the same (demoNow, seed) produces byte-identical output, so the
 * curated incident ids the console deep-links to stay stable across reseeds.
 */
import { seedDatabase } from '../lib/seed/insert.ts';

const demoNow = process.env.DEMO_NOW ?? new Date().toISOString();
const seed = Number(process.env.SEED ?? 20260904);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

console.log(`seeding corpus at demoNow=${demoNow} seed=${seed}`);
const corpus = await seedDatabase(demoNow, seed);
console.log(
  `seeded: ${corpus.brands.length} brands, ${corpus.creators.length} creators, ` +
    `${corpus.licensedAssets.length} assets, ${corpus.incidents.length} incidents`,
);
