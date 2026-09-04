/**
 * SCENARIO_MANIFEST — for every hand-authored record in the seed corpus, a plain-English note
 * saying why it exists and which detector/state it is meant to exercise.
 *
 * This is deliberately decoupled from `generate()`'s main assembly: it only needs `demoNow` and
 * the demo tenant's brands (by name, so it can reuse them exactly the way `curated.ts` does) plus
 * `seed` (so it can enumerate the same persona-level disambiguation fixtures `personas.ts`
 * hand-places into the creator pool). Call `buildScenarioManifest(demoNow, seed, brands,
 * destinations)` with the SAME arguments used to build the rest of the corpus to get a manifest
 * that matches it exactly.
 */
import { buildCreators } from './personas';
import { buildCurated } from './curated';
import type { AdvertiserDestinationRow, BrandRow, ScenarioManifestEntry } from './types';

export function buildScenarioManifest(
  demoNow: string,
  seed: number,
  brands: BrandRow[],
  destinations: AdvertiserDestinationRow[],
): ScenarioManifestEntry[] {
  const tenantId = brands[0]?.tenant_id;
  if (!tenantId) throw new Error('buildScenarioManifest: at least one brand is required');

  // Persona-level fixtures (near-duplicates, a handle change, a shared management email, a
  // transferred account) — hand-placed in personas.ts, documented here from their own notes.
  const personas = buildCreators(seed, 54);
  const personaEntries: ScenarioManifestEntry[] = personas
    .filter((p) => p.fixtureNote)
    .map((p) => ({
      id: p.id,
      entity: 'creator',
      label: `Persona fixture — ${p.displayName} (@${p.handle})`,
      note: p.fixtureNote!,
    }));

  // Curated deal/incident scenarios (the hero story, the two additional SEV-0s, and the date
  // boundary fixtures) — each documents itself via `note(...)` calls inside buildCurated.
  const curated = buildCurated(demoNow, tenantId, brands, destinations);

  return [...personaEntries, ...curated.manifest];
}

/**
 * Convenience grouping, for anything (an admin UI, a printed appendix) that wants the manifest
 * organized by entity kind rather than as one flat list.
 */
export function groupScenarioManifestByEntity(
  entries: readonly ScenarioManifestEntry[],
): Record<string, ScenarioManifestEntry[]> {
  const out: Record<string, ScenarioManifestEntry[]> = {};
  for (const e of entries) {
    (out[e.entity] ??= []).push(e);
  }
  return out;
}
