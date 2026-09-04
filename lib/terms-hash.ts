/**
 * Canonical content hash for `acceptance_record.content_hash` — "sha256 of the exact terms
 * accepted" per `db/migrations/0001_core.sql`. The engine (`lib/engine/coverage.ts`) requires the
 * creator's and buyer's hashes to be EQUAL before treating a licence as agreed by both parties.
 *
 * An adversarial review found the creator and buyer `/accept` routes each assembling their OWN
 * `TermsForHash` snapshot — the creator route hardcoded `adAccountIds: []` while the buyer route
 * used the real list, so the two hashes could never match BY CONSTRUCTION and no deal could ever be
 * accepted. `loadCanonicalTerms` is now the ONE place that snapshot is built, straight from the
 * database; BOTH `/accept` routes must call it and hash exactly what it returns.
 *
 * Reuses `canonicalJson` from `lib/contract/incident.ts` rather than re-implementing key-sorted
 * JSON serialization a third time in this codebase. Note `canonicalJson` sorts OBJECT keys but does
 * NOT reorder arrays — `compiledControls` is therefore queried with an explicit, stable `ORDER BY`
 * below, so two callers loading the same version always see the same array order.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { canonicalJson } from '@/lib/contract/incident';
import { readJsonb } from '@/lib/db';

export interface TermsForHash {
  licenseTermVersionId: string;
  windowStart: string | null;
  windowEnd: string | null;
  priceUsd: number | null;
  destinationLegalEntity: string | null;
  adAccountIds: string[];
  compiledControls: unknown[];
}

export function computeContentHash(terms: TermsForHash): string {
  return createHash('sha256').update(canonicalJson(terms), 'utf8').digest('hex');
}

/**
 * The ONE authoritative canonical terms snapshot for a license_term_version. Both `/accept` routes
 * MUST call this — neither may assemble its own `TermsForHash`.
 */
export async function loadCanonicalTerms(sql: Sql, licenseTermVersionId: string): Promise<TermsForHash | null> {
  const [row] = await sql<Record<string, unknown>[]>`
    select ltv.window_start, ltv.window_end, ltv.price_usd,
           ad.legal_entity as destination_legal_entity, ad.ad_account_ids
      from license_term_version ltv
      join license_term lt on lt.id = ltv.license_term_id
      join advertiser_destination ad on ad.id = lt.destination_id
     where ltv.id = ${licenseTermVersionId}
     limit 1
  `;
  if (!row) return null;

  const controls = await sql<{ constraint_json: unknown }[]>`
    select constraint_json from compiled_control
     where license_term_version_id = ${licenseTermVersionId}
     order by obligation_instance_id asc
  `;

  return {
    licenseTermVersionId,
    windowStart: (row.window_start as string | null) ?? null,
    windowEnd: (row.window_end as string | null) ?? null,
    priceUsd: row.price_usd === null || row.price_usd === undefined ? null : Number(row.price_usd),
    destinationLegalEntity: row.destination_legal_entity ? String(row.destination_legal_entity) : null,
    adAccountIds: (row.ad_account_ids as string[] | null) ?? [],
    compiledControls: controls.map((c) => readJsonb(c.constraint_json, 'compiled_control.constraint_json')),
  };
}

/** Convenience wrapper: loads the canonical snapshot and hashes it in one call. Null if no such version. */
export async function computeCanonicalContentHash(sql: Sql, licenseTermVersionId: string): Promise<string | null> {
  const terms = await loadCanonicalTerms(sql, licenseTermVersionId);
  return terms ? computeContentHash(terms) : null;
}
