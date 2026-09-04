/**
 * Canonical content hash for `acceptance_record.content_hash` — "sha256 of the exact terms
 * accepted" per `db/migrations/0001_core.sql`. Shared by the creator `/accept` and buyer `/accept`
 * routes so both parties hash the SAME canonical shape of the SAME license_term_version, making the
 * two stored hashes directly comparable (a mismatch would mean the two parties saw the page at
 * different terms, e.g. mid-amendment).
 *
 * Reuses `canonicalJson` from `lib/contract/incident.ts` rather than re-implementing key-sorted
 * JSON serialization a third time in this codebase.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '@/lib/contract/incident';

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
