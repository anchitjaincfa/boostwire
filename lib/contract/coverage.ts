/**
 * The rights-coverage graph — the product's hero artefact.
 *
 * For any observed ad at any instant, this is the chain that must hold for the use to be lawful.
 * When it fails, the UI highlights the PRECISE BROKEN EDGE rather than showing a generic red banner.
 *
 * Codex round 4 (Q2) found the fatal gap in the first draft: creative identity and lineage.
 * Without `observed_creative_version --derives_from--> licensed_asset`, Boostwire could "prove"
 * that an ad running post B is covered by a valid authorization for post A.
 */
import { z } from 'zod';
import type { ClaimKey } from './attestation';

export const CoverageNodeKind = z.enum([
  'clause',
  'license_term_version', // immutable; an amendment creates a NEW version, never mutates
  'compiled_control',
  'authorization',
  'destination',
  'licensed_asset',
  'observed_creative_version', // what was actually running
  'observed_delivery_interval', // when it actually delivered — not a planned flight
]);
export type CoverageNodeKind = z.infer<typeof CoverageNodeKind>;

export const CoverageNode = z.object({
  id: z.string(), // STABLE across evaluations — never an array index (seam guard, W1<->W4)
  kind: CoverageNodeKind,
  label: z.string(),
  detail: z.record(z.string(), z.unknown()).default({}),
});
export type CoverageNode = z.infer<typeof CoverageNode>;

/**
 * Edge states. Strict meanings — Codex round 4:
 *   satisfied : sufficient FRESH evidence establishes the predicate
 *   broken    : sufficient FRESH evidence establishes the predicate is FALSE
 *   unproven  : missing, stale, conflicting, malformed, or evaluator-failed
 *
 * `stale` and `conflicting` are NOT edge states — they live in `reasonCodes`.
 * A conflict alone is `unproven`, never `broken`: Boostwire has no authoritative platform source,
 * so a disagreement means we cannot conclude, not that we have proved a violation. It still blocks
 * launch and raises SEV-1.
 */
export const EdgeState = z.enum(['satisfied', 'unproven', 'broken']);
export type EdgeState = z.infer<typeof EdgeState>;

export const ReasonCode = z.enum([
  'no_evidence',
  'evidence_stale',
  'evidence_conflicting',
  'evidence_malformed',
  'evaluator_failed',
  'one_sided_only',
  'acceptance_terms_mismatch',
  'outside_window',
  'destination_mismatch',
  'asset_lineage_mismatch',
  'edit_not_permitted',
  'spend_over_cap',
  'geo_out_of_scope',
  'platform_revoked',
  'contract_terminated',
  'grant_broader_than_license',
  'stop_proof_missing',
]);
export type ReasonCode = z.infer<typeof ReasonCode>;

export const CoverageEdge = z.object({
  /** STABLE id: `${from}->${to}:${predicate}`. Enables deep links, animation, timeline diffing. */
  id: z.string(),
  from: z.string(),
  to: z.string(),
  predicate: z.string(),
  state: EdgeState,
  reasonCodes: z.array(ReasonCode).default([]),
  /** Evidence hangs on the EDGE, not only under the flight node (Codex round 4, Q2). */
  evidenceRefs: z.array(z.string()).default([]),
  claimKeys: z.array(z.string()).default([]),
  /** Which agreement clause produced this predicate — powers "blocked by clause 4.2". */
  sourceClauseId: z.string().nullable().default(null),
  explain: z.string(),
});
export type CoverageEdge = z.infer<typeof CoverageEdge>;

/** any broken -> uncovered ; else any unproven -> unprovable ; else covered */
export const CoverageVerdict = z.enum(['covered', 'unprovable', 'uncovered']);
export type CoverageVerdict = z.infer<typeof CoverageVerdict>;

export const CoverageGraph = z.object({
  /**
   * SEAM GUARD (Codex round 4, W1<->W4): "W1 may return `edges` as a keyed object while W4 expects
   * an array." Both are ARRAYS, and the schema is `.strict()` so a keyed object fails to parse
   * instead of type-asserting its way into the UI.
   */
  nodes: z.array(CoverageNode),
  edges: z.array(CoverageEdge),
  verdict: CoverageVerdict,
  /** The instant this graph describes. Echoed back so the UI can never silently show "now". */
  asOf: z.string().datetime(),
  subjectAdKey: z.string(),
}).strict();
export type CoverageGraph = z.infer<typeof CoverageGraph>;

export function aggregateVerdict(edges: readonly CoverageEdge[]): CoverageVerdict {
  if (edges.some((e) => e.state === 'broken')) return 'uncovered';
  if (edges.some((e) => e.state === 'unproven')) return 'unprovable';
  return 'covered';
}

export function edgeId(from: string, to: string, predicate: string): string {
  return `${from}->${to}:${predicate}`;
}

/**
 * Map an evidence assessment onto an edge state. The single place this translation happens, so
 * "conflict means unproven, not broken" cannot be re-decided differently by another workstream.
 */
export function stateFromEvidence(input: {
  proven: boolean;
  agreement: 'not_comparable' | 'agree' | 'conflict';
  anyStale: boolean;
  anyPresent: boolean;
  /** Set only when fresh evidence positively establishes the predicate is FALSE. */
  disprovenByFreshEvidence: boolean;
}): { state: EdgeState; reasonCodes: ReasonCode[] } {
  const reasons: ReasonCode[] = [];
  if (input.disprovenByFreshEvidence) return { state: 'broken', reasonCodes: reasons };
  if (input.agreement === 'conflict') reasons.push('evidence_conflicting');
  if (input.anyStale) reasons.push('evidence_stale');
  if (!input.anyPresent) reasons.push('no_evidence');
  else if (input.agreement === 'not_comparable') reasons.push('one_sided_only');
  return input.proven && reasons.length === 0
    ? { state: 'satisfied', reasonCodes: [] }
    : { state: 'unproven', reasonCodes: reasons };
}

/** Non-applicable predicates are OMITTED from the graph, never marked `not_applicable`. */
export type MaybeEdge = CoverageEdge | null;
export const compact = (edges: readonly MaybeEdge[]): CoverageEdge[] =>
  edges.filter((e): e is CoverageEdge => e !== null);

export type { ClaimKey };
