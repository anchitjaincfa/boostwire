/**
 * Evidence.
 *
 * Codex round 4 (Q-A) rejected the original single `EvidenceGrade` enum outright:
 *
 *   "It conflates three independent facts: who supplied evidence, whether their values agree,
 *    and whether each item is fresh."
 *
 * So there is no persisted grade. We persist ATOMIC ATTESTATIONS and COMPUTE an assessment at a
 * requested instant. `creator_declared` / `corroborated` / `conflicting` survive only as
 * presentation labels derived at render time — never stored as truth.
 */
import { z } from 'zod';
import type { DemoInstant } from './clock';

export const AttestingParty = z.enum(['creator', 'buyer']);
export type AttestingParty = z.infer<typeof AttestingParty>;

export const EvidenceMethod = z.enum(['typed_attestation', 'csv_import', 'screenshot', 'document']);
export type EvidenceMethod = z.infer<typeof EvidenceMethod>;

/**
 * Claims are the atoms that can be attested about. A claim key names ONE comparable fact.
 * Two parties attesting the same key is what makes a diff possible.
 */
export const ClaimKey = z.enum([
  'authorization.window_start',
  'authorization.window_end',
  'authorization.method',
  'authorization.destination_ad_account',
  'authorization.revoked',
  'flight.is_delivering',
  'flight.first_delivered_at',
  'flight.last_delivered_at',
  'flight.ads_consuming_asset',
  'flight.spend_usd',
  'creative.version_matches_licensed_asset',
  'creative.edits_applied',
  'winddown.all_consuming_ads_deleted',
]);
export type ClaimKey = z.infer<typeof ClaimKey>;

export const Attestation = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  subjectType: z.string().min(1),
  subjectId: z.string().uuid(),
  claimKey: ClaimKey,
  /** Canonically normalized BEFORE storage, so comparison is value equality, not string equality. */
  normalizedValue: z.unknown(),
  attestingParty: AttestingParty,
  attestorId: z.string().min(1),
  recordedByActorId: z.string().min(1),
  method: EvidenceMethod,
  evidenceRef: z.string().nullable(),
  /** VALID TIME — when the fact allegedly held. Freshness is measured from this. */
  observedAt: z.string().datetime(),
  /** KNOWN TIME — when Boostwire learned it. Bitemporal: needed for honest historical replay. */
  recordedAt: z.string().datetime(),
  supersedesId: z.string().uuid().nullable(),
  revokedAt: z.string().datetime().nullable(),
});
export type Attestation = z.infer<typeof Attestation>;

export type Freshness = 'current' | 'stale';
export type Agreement = 'not_comparable' | 'agree' | 'conflict';

export interface AssessedSide {
  attestation: Attestation;
  freshness: Freshness;
}

export interface EvidenceAssessment {
  claimKey: ClaimKey;
  creator: AssessedSide | null;
  buyer: AssessedSide | null;
  /** Independent of freshness. Two stale values can agree; that does not make them proof. */
  agreement: Agreement;
}

/**
 * Freshness SLAs, in milliseconds, per claim and party.
 *
 * Buyer-observed delivery state goes stale fast — an ad can be switched on at any moment, so
 * week-old proof that it was off is worth little. A creator's statement about what window they
 * granted is stable, so it decays slowly.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const SLA: Partial<Record<ClaimKey, Partial<Record<AttestingParty, number>>>> = {
  'flight.is_delivering': { buyer: 2 * DAY, creator: 7 * DAY },
  'flight.spend_usd': { buyer: 7 * DAY },
  'flight.ads_consuming_asset': { buyer: 3 * DAY },
  'winddown.all_consuming_ads_deleted': { buyer: 3 * DAY },
  'authorization.revoked': { creator: 7 * DAY, buyer: 7 * DAY },
};
const DEFAULT_SLA = 30 * DAY;

export function slaFor(claimKey: ClaimKey, party: AttestingParty): number {
  return SLA[claimKey]?.[party] ?? DEFAULT_SLA;
}

/**
 * Freshness is measured from `observedAt`, NEVER `recordedAt`.
 * Codex: "A month-old screenshot uploaded today is still month-old evidence."
 */
export function freshnessOf(a: Attestation, asOf: DemoInstant): Freshness {
  if (a.revokedAt !== null) return 'stale';
  const observed = Date.parse(a.observedAt);
  const at = Date.parse(asOf);
  return at <= observed + slaFor(a.claimKey, a.attestingParty) ? 'current' : 'stale';
}

/** Deterministic canonical comparison. Order-insensitive for arrays of scalars. */
export function valuesAgree(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).sort().join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  if (typeof v === 'string') {
    // Instants compare as instants, not as strings: '2026-09-30T00:00:00Z' === '2026-09-30T00:00:00.000+00:00'
    const t = Date.parse(v);
    if (!Number.isNaN(t) && /\d{4}-\d{2}-\d{2}/.test(v)) return `@${t}`;
  }
  return JSON.stringify(v);
}

/**
 * Build the assessment for one claim. Picks the latest non-superseded attestation per party.
 */
export function assess(
  claimKey: ClaimKey,
  attestations: readonly Attestation[],
  asOf: DemoInstant,
): EvidenceAssessment {
  const relevant = attestations.filter((a) => a.claimKey === claimKey);
  const superseded = new Set(relevant.map((a) => a.supersedesId).filter(Boolean) as string[]);
  const live = relevant.filter((a) => !superseded.has(a.id));

  const pick = (p: AttestingParty): AssessedSide | null => {
    const forParty = live
      .filter((a) => a.attestingParty === p)
      .sort((x, y) => Date.parse(y.observedAt) - Date.parse(x.observedAt));
    const a = forParty[0];
    return a ? { attestation: a, freshness: freshnessOf(a, asOf) } : null;
  };

  const creator = pick('creator');
  const buyer = pick('buyer');

  let agreement: Agreement = 'not_comparable';
  if (creator && buyer) {
    agreement = valuesAgree(creator.attestation.normalizedValue, buyer.attestation.normalizedValue)
      ? 'agree'
      : 'conflict';
  }
  return { claimKey, creator, buyer, agreement };
}

/**
 * Presentation label ONLY. Derived at render time, never persisted.
 * Kept as a function so that no column anywhere can hold one of these words.
 */
export type PresentationLabel =
  | 'unknown'
  | 'creator_declared'
  | 'buyer_observed'
  | 'corroborated'
  | 'conflicting'
  | 'stale';

export function presentationLabel(a: EvidenceAssessment): PresentationLabel {
  const c = a.creator;
  const b = a.buyer;
  if (!c && !b) return 'unknown';
  if (a.agreement === 'conflict') return 'conflicting';
  if (c && b && a.agreement === 'agree') {
    return c.freshness === 'current' && b.freshness === 'current' ? 'corroborated' : 'stale';
  }
  const only = c ?? b!;
  if (only.freshness === 'stale') return 'stale';
  return only.attestation.attestingParty === 'creator' ? 'creator_declared' : 'buyer_observed';
}

/**
 * Is this claim PROVEN at `asOf`? Requires both parties current and agreeing.
 * Anything less is not proof — that is the whole point of the product.
 */
export function isProven(a: EvidenceAssessment): boolean {
  return (
    a.agreement === 'agree' &&
    a.creator?.freshness === 'current' &&
    a.buyer?.freshness === 'current'
  );
}
