/**
 * Presentation-only label maps for the operator console.
 *
 * Deliberately NOT part of the frozen contract: these are UI copy, not facts. If the contract adds
 * a new enum member, the `Record<X, ...>` types below stop compiling — the same "exhaustiveness as
 * a compile error" trick the contract uses for Lane.
 */
import type { RootCauseCode, ExposurePredicate, Lane } from '@/lib/contract/incident';
import type { CoverageNodeKind, EdgeState, ReasonCode } from '@/lib/contract/coverage';

export const ROOT_CAUSE_LABEL: Record<RootCauseCode, string> = {
  LICENSE_TERM_ENDED: 'Licence term ended',
  LICENSE_NOT_YET_STARTED: 'Licence term has not started yet',
  LICENSE_TERMINATED: 'Contract terminated',
  AUTHORIZATION_WINDOW_CONFLICT: 'Authorization window disputed',
  AUTHORIZATION_REVOKED: 'Platform authorization revoked',
  AUTHORIZATION_BROADER_THAN_LICENSE: 'Authorization broader than the licence',
  DESTINATION_MISMATCH: 'Destination mismatch',
  WRONG_ACCOUNT_REDEMPTION: 'Redeemed in an unnamed ad account',
  UNKNOWN_AD_CONSUMING_ASSET: 'Unknown ad consuming a licensed asset',
  DUPLICATE_ADS_CONSUMING_ASSET: 'Duplicate ads consuming the same asset',
  ASSET_LINEAGE_MISMATCH: 'Creative does not derive from the licensed asset',
  EDIT_OUTSIDE_SCOPE: 'Creative edited beyond permitted scope',
  SPEND_CAP_EXCEEDED: 'Spend cap exceeded',
  GEO_OUT_OF_SCOPE: 'Delivered outside licensed territory',
  DISCLOSURE_INADEQUATE: 'Inadequate disclosure',
  CLAIM_UNSUBSTANTIATED: 'Unsubstantiated claim',
  MUSIC_RIGHTS_MISSING: 'Music rights missing',
  CO_RIGHTS_MISSING: 'Co-star / featured rights missing',
  POST_UNAVAILABLE: 'Source post unavailable',
  STOP_PROOF_MISSING: 'No proof of stop after the boundary',
  RENEWAL_GAP: 'Gap between renewal and expiry',
  EVIDENCE_STALE_FOR_ACTIVE_FLIGHT: 'Evidence stale for an active flight',
};

export const EXPOSURE_LABEL: Record<ExposurePredicate, string> = {
  buyer_reports_active_delivery: 'Buyer reports the ad is actively delivering right now.',
  delivery_observed_after_boundary: 'Delivery was observed after the rights boundary.',
  live_before_boundary_and_stop_proof_missing:
    'Was live before the boundary and no stop proof has been supplied.',
  confirmed_wrong_account_redemption:
    'Confirmed redeemed in an account never named on the licence.',
};

export function primaryActionLabel(lane: Lane, ownerName: string | null): string {
  const unowned = ownerName === null;
  switch (lane) {
    case 'stop_now':
      return unowned ? 'Claim & run stop-now protocol' : 'Run stop-now protocol';
    case 'due_today':
      return unowned ? 'Claim & resolve before deadline' : 'Resolve before deadline';
    case 'waiting_externally':
      return 'Chase external party';
    case 'upcoming_boundaries':
      return 'Review before boundary';
    case 'monitoring':
      return 'Triage';
    default: {
      const _exhaustive: never = lane;
      return _exhaustive;
    }
  }
}

export const NODE_KIND_LABEL: Record<CoverageNodeKind, string> = {
  clause: 'Clause',
  license_term_version: 'Licence term',
  compiled_control: 'Compiled control',
  authorization: 'Authorization',
  destination: 'Destination',
  licensed_asset: 'Licensed asset',
  observed_creative_version: 'Observed creative',
  observed_delivery_interval: 'Observed delivery',
};

export const EDGE_STATE_META: Record<EdgeState, { label: string; description: string }> = {
  satisfied: {
    label: 'Satisfied',
    description: 'Sufficient, corroborated, FRESH evidence establishes this predicate holds.',
  },
  unproven: {
    label: 'Unproven',
    description:
      'Missing, stale, conflicting or one-sided evidence. Not proof of a violation — Boostwire simply cannot establish it. Still blocks launch.',
  },
  broken: {
    label: 'Broken',
    description: 'Fresh evidence positively establishes this predicate is FALSE.',
  },
};

export const REASON_CODE_LABEL: Record<ReasonCode, string> = {
  no_evidence: 'No evidence on file',
  evidence_stale: 'Evidence has gone stale',
  evidence_conflicting: 'Creator and buyer disagree',
  evidence_malformed: 'Evidence was malformed',
  evaluator_failed: 'Evaluator failed to resolve this',
  acceptance_terms_mismatch:
    'Both parties signed, but they signed different snapshots of the terms — the content hashes do not match',
  one_sided_only: 'Only one party has attested',
  outside_window: 'Outside the required window',
  destination_mismatch: 'Wrong destination account',
  asset_lineage_mismatch: 'Creative does not derive from the licensed asset',
  edit_not_permitted: 'Edit not permitted by the licence',
  spend_over_cap: 'Spend exceeds the agreed cap',
  geo_out_of_scope: 'Delivered outside the licensed territory',
  platform_revoked: 'Platform authorization was revoked',
  contract_terminated: 'Contract was terminated',
  grant_broader_than_license: 'Platform grant is broader than the licence',
  stop_proof_missing: 'No proof every consuming ad was stopped',
};
