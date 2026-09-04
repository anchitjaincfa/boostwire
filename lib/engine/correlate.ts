/**
 * Correlation: coverage graphs -> INCIDENTS.
 *
 * This is the step Codex round 3 rejected the first design over. A single expired licence trips
 * several predicates at once — delivery after expiry, stop proof missing, stale buyer evidence,
 * duplicate consuming ads. Rendering six red rows teaches the operator to ignore the queue.
 *
 * So: findings are grouped by ROOT CAUSE into one incident, deduped by the fingerprint tuple.
 * The scope of a licence-expiry incident is the LICENCE TERM BOUNDARY, deliberately not the ad
 * ids — otherwise two duplicate ads would split into two incidents, which is exactly the bug.
 */
import {
  type Incident,
  type IncidentFinding,
  type RootCauseCode,
  type Severity,
  type ExposurePredicate,
  FINGERPRINT_VERSION,
  fingerprint,
  type FingerprintInput,
} from '@/lib/contract/incident';
import type { CoverageEdge, CoverageGraph, ReasonCode } from '@/lib/contract/coverage';
import type { DemoInstant } from '@/lib/contract/clock';
import { resolveWindow } from '@/lib/contract/time';
import type { EvaluationInput } from './coverage';

export interface CorrelatedIncident {
  fingerprint: string;
  fingerprintInput: FingerprintInput;
  rootCauseCode: RootCauseCode;
  severity: Severity;
  title: string;
  safeThrough: string | null;
  exposurePredicates: ExposurePredicate[];
  findings: Omit<IncidentFinding, 'id' | 'incidentId'>[];
}

/**
 * Which root cause does a failing predicate belong to?
 *
 * The predicate NAME alone is not enough, and reading it that way produced wrong incidents: a
 * platform-revoked grant was filed as an "authorization window conflict", delivery BEFORE the
 * licence started was filed as "licence ended", and a term accepted by only one party was also
 * filed as "licence ended". The operator then gets the wrong title, the wrong remediation scope and
 * the wrong runbook. So the reason codes and the boundary DIRECTION disambiguate.
 */
function rootCauseFor(edge: CoverageEdge, input: EvaluationInput, asOf: DemoInstant): RootCauseCode {
  const has = (r: ReasonCode) => edge.reasonCodes.includes(r);

  switch (edge.predicate) {
    case 'term_accepted_by_both_parties':
      // Nothing to do with expiry: the agreement was never properly formed.
      return 'LICENSE_NOT_YET_STARTED';
    case 'contract_not_terminated':
      return 'LICENSE_TERMINATED';
    case 'delivery_within_licence_window': {
      // Before the start and after the end are different problems with different remedies.
      const end = boundaryMs(input);
      const first = input.observedAd.firstDeliveredAt;
      if (end !== null && first !== null && Date.parse(first) < startBoundaryMs(input)) {
        return 'LICENSE_NOT_YET_STARTED';
      }
      return 'LICENSE_TERM_ENDED';
    }
    case 'delivery_within_authorization_window':
      if (has('platform_revoked')) return 'AUTHORIZATION_REVOKED';
      if (has('evidence_stale') && input.observedAd.status === 'active') {
        return 'EVIDENCE_STALE_FOR_ACTIVE_FLIGHT';
      }
      return 'AUTHORIZATION_WINDOW_CONFLICT';
    case 'ad_runs_in_named_account':
      return 'WRONG_ACCOUNT_REDEMPTION';
    case 'creative_derives_from_licensed_asset':
      return 'ASSET_LINEAGE_MISMATCH';
    case 'edits_within_scope':
      return 'EDIT_OUTSIDE_SCOPE';
    case 'spend_within_cap':
      return 'SPEND_CAP_EXCEEDED';
    case 'geo_within_scope':
      return 'GEO_OUT_OF_SCOPE';
    case 'grant_not_broader_than_licence':
      return 'AUTHORIZATION_BROADER_THAN_LICENSE';
    case 'consuming_ads_provably_stopped':
      return 'STOP_PROOF_MISSING';
    default:
      // An unevaluated accepted control (`control_evaluated:*`) lands here.
      return 'UNKNOWN_AD_CONSUMING_ASSET';
  }
}

function startBoundaryMs(input: EvaluationInput): number {
  try {
    return resolveWindow({
      start: input.licenseTermVersion.windowStart,
      end: input.licenseTermVersion.windowEnd,
      endInclusive: input.licenseTermVersion.endInclusive,
      timezone: input.licenseTermVersion.controllingTimezone,
    }).startMs;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

/**
 * Scope resolution — the heart of dedupe.
 *
 * The rule from Codex round 4 Q3: `remediation_scope` is the SMALLEST INDEPENDENTLY FIXABLE UNIT.
 * For a licence expiry that is the licence-term boundary (fix the licence and every consuming ad is
 * fixed at once). For a wrong-account redemption it is the account (all ads in that account are
 * findings on one incident). Only for an unknown ad is the scope the ad itself.
 */
function scopeFor(
  root: RootCauseCode,
  input: EvaluationInput,
): Pick<
  FingerprintInput,
  'governedSubjectType' | 'governedSubjectId' | 'obligationType' | 'obligationInstanceId' | 'remediationScopeType' | 'remediationScopeId'
> {
  switch (root) {
    case 'LICENSE_TERM_ENDED':
    case 'LICENSE_NOT_YET_STARTED':
    case 'LICENSE_TERMINATED':
    case 'STOP_PROOF_MISSING':
    case 'RENEWAL_GAP':
      return {
        governedSubjectType: 'licensed_asset',
        governedSubjectId: input.licensedAssetId,
        obligationType: 'license_term',
        obligationInstanceId: input.licenseTermVersion.licenseTermId,
        remediationScopeType: 'license_term',
        // NOT the ad ids — that is what would split duplicate ads into separate incidents.
        remediationScopeId: input.licenseTermVersion.licenseTermId,
      };
    case 'AUTHORIZATION_WINDOW_CONFLICT':
    case 'AUTHORIZATION_REVOKED':
    case 'EVIDENCE_STALE_FOR_ACTIVE_FLIGHT':
      return {
        governedSubjectType: 'authorization',
        governedSubjectId: input.authorization.id,
        obligationType: 'authorization_grant',
        obligationInstanceId: input.authorization.id,
        remediationScopeType: 'authorization',
        remediationScopeId: input.authorization.id,
      };
    case 'AUTHORIZATION_BROADER_THAN_LICENSE':
      return {
        governedSubjectType: 'authorization',
        governedSubjectId: input.authorization.id,
        obligationType: 'authorization_grant',
        obligationInstanceId: input.authorization.id,
        remediationScopeType: 'destination_account',
        remediationScopeId: input.destination.id,
      };
    case 'WRONG_ACCOUNT_REDEMPTION':
    case 'DESTINATION_MISMATCH':
      return {
        governedSubjectType: 'destination',
        governedSubjectId: input.destination.id,
        obligationType: 'compiled_control',
        obligationInstanceId: input.destination.id,
        remediationScopeType: 'destination_account',
        // Scope is the offending ACCOUNT; every ad inside it is a finding, not its own incident.
        remediationScopeId: input.observedAd.adAccountId,
      };
    case 'ASSET_LINEAGE_MISMATCH':
    case 'EDIT_OUTSIDE_SCOPE':
      return {
        governedSubjectType: 'creative_version',
        governedSubjectId: input.observedAd.creativeVersionId ?? input.observedAd.id,
        obligationType: 'compiled_control',
        obligationInstanceId: input.licenseTermVersion.licenseTermId,
        remediationScopeType: 'creative_version',
        remediationScopeId: input.observedAd.creativeVersionId ?? input.observedAd.id,
      };
    case 'SPEND_CAP_EXCEEDED':
      return {
        governedSubjectType: 'licensed_asset',
        governedSubjectId: input.licensedAssetId,
        obligationType: 'compiled_control',
        obligationInstanceId: `${input.licenseTermVersion.licenseTermId}:spend`,
        remediationScopeType: 'spend_control',
        remediationScopeId: `${input.licenseTermVersion.licenseTermId}:spend`,
      };
    default:
      return {
        governedSubjectType: 'observed_ad',
        governedSubjectId: input.observedAd.id,
        obligationType: 'compiled_control',
        obligationInstanceId: input.licenseTermVersion.licenseTermId,
        remediationScopeType: 'observed_ad',
        remediationScopeId: input.observedAd.id,
      };
  }
}

/**
 * Severity is CONTEXTUAL, not per-detector.
 *
 * Codex round 3: "a destination conflict on a live ad is SEV-0; a disagreement about a future end
 * date may be SEV-1 or SEV-2. A stale attestation is only SEV-0 when it destroys proof of coverage
 * for an active flight."
 *
 * And SEV-0 requires invalid rights PLUS an exposure predicate — never "plausibly live".
 */
export function severityFor(
  root: RootCauseCode,
  edges: readonly CoverageEdge[],
  input: EvaluationInput,
  asOf: DemoInstant,
): { severity: Severity; exposure: ExposurePredicate[] } {
  const exposure = exposurePredicates(input, asOf);
  const anyBroken = edges.some((e) => e.state === 'broken');
  const hasExposure = exposure.length > 0;

  // SEV-0: rights are invalid AND there is a defensible exposure predicate.
  if (anyBroken && hasExposure) return { severity: 'SEV_0', exposure };

  // Broken rights with no live exposure still blocks anything new.
  if (anyBroken) return { severity: 'SEV_1', exposure };

  // Unproven blocks launch but is not proof of a violation.
  const anyUnproven = edges.some((e) => e.state === 'unproven');
  if (anyUnproven) {
    const conflicting = edges.some((e) => e.reasonCodes.includes('evidence_conflicting'));
    const staleOnActive =
      edges.some((e) => e.reasonCodes.includes('evidence_stale')) && isCurrentlyDelivering(input);
    if (conflicting || staleOnActive) return { severity: 'SEV_1', exposure };
    return { severity: 'SEV_2', exposure };
  }
  return { severity: 'SEV_3', exposure };
}

function isCurrentlyDelivering(input: EvaluationInput): boolean {
  return input.observedAd.status === 'active';
}

export function exposurePredicates(input: EvaluationInput, asOf: DemoInstant): ExposurePredicate[] {
  const out: ExposurePredicate[] = [];
  const atMs = Date.parse(asOf);

  if (input.observedAd.status === 'active') out.push('buyer_reports_active_delivery');

  const licenceEnd = boundaryMs(input);
  if (licenceEnd !== null && input.observedAd.lastDeliveredAt) {
    if (Date.parse(input.observedAd.lastDeliveredAt) >= licenceEnd) {
      out.push('delivery_observed_after_boundary');
    }
  }
  if (
    licenceEnd !== null &&
    atMs >= licenceEnd &&
    input.observedAd.firstDeliveredAt !== null &&
    Date.parse(input.observedAd.firstDeliveredAt) < licenceEnd &&
    input.windDown?.proofArtifactId == null &&
    input.observedAd.status !== 'deleted'
  ) {
    out.push('live_before_boundary_and_stop_proof_missing');
  }
  if (!input.destination.adAccountIds.includes(input.observedAd.adAccountId)) {
    out.push('confirmed_wrong_account_redemption');
  }
  return [...new Set(out)];
}

function boundaryMs(input: EvaluationInput): number | null {
  try {
    return resolveWindow({
      start: input.licenseTermVersion.windowStart,
      end: input.licenseTermVersion.windowEnd,
      endInclusive: input.licenseTermVersion.endInclusive,
      timezone: input.licenseTermVersion.controllingTimezone,
    }).endExclusiveMs;
  } catch {
    return null;
  }
}

/**
 * Group failing edges into incidents. Multiple failing predicates that share a root cause and a
 * remediation scope collapse into ONE incident carrying several findings.
 */
export function correlate(
  graph: CoverageGraph,
  input: EvaluationInput,
  asOf: DemoInstant,
): CorrelatedIncident[] {
  const failing = graph.edges.filter((e) => e.state !== 'satisfied');
  if (failing.length === 0) return [];

  const byFingerprint = new Map<string, { root: RootCauseCode; edges: CoverageEdge[]; fpi: FingerprintInput }>();

  for (const edge of failing) {
    const root = rootCauseFor(edge, input, asOf);
    const fpi: FingerprintInput = {
      fingerprintVersion: FINGERPRINT_VERSION,
      tenantId: input.tenantId,
      rootCauseCode: root,
      ...scopeFor(root, input),
    };
    const fp = fingerprint(fpi);
    const existing = byFingerprint.get(fp);
    if (existing) existing.edges.push(edge);
    else byFingerprint.set(fp, { root, edges: [edge], fpi });
  }

  const licenceEnd = boundaryMs(input);

  return [...byFingerprint.entries()].map(([fp, group]) => {
    const { severity, exposure } = severityFor(group.root, group.edges, input, asOf);
    return {
      fingerprint: fp,
      fingerprintInput: group.fpi,
      rootCauseCode: group.root,
      severity,
      title: titleFor(group.root, input),
      safeThrough: licenceEnd !== null ? new Date(licenceEnd - 1).toISOString() : null,
      exposurePredicates: exposure,
      findings: group.edges.map((e) => ({
        detectorId: e.predicate,
        summary: e.explain,
        payload: {
          edgeId: e.id,
          state: e.state,
          reasonCodes: e.reasonCodes,
          sourceClauseId: e.sourceClauseId,
          adKey: graph.subjectAdKey,
          // SEAM (found during integration): the handoff surface decides whether to BLOCK a
          // credential reveal by looking for the licence/asset id in this payload. Without these
          // two keys the lookup silently matches nothing, and an open SEV-0 would fail to block a
          // reveal. Both sides are asserted together in tests/contract/integration.test.ts.
          licenseTermId: input.licenseTermVersion.licenseTermId,
          licensedAssetId: input.licensedAssetId,
        },
        observedAt: asOf,
      })),
    };
  });
}

function titleFor(root: RootCauseCode, input: EvaluationInput): string {
  const asset = input.licensedAssetLabel;
  switch (root) {
    case 'LICENSE_TERM_ENDED': return `Licence ended — ads may still be consuming “${asset}”`;
    case 'LICENSE_NOT_YET_STARTED': return `Licence not in force — “${asset}”`;
    case 'LICENSE_TERMINATED': return `Contract terminated — “${asset}”`;
    case 'AUTHORIZATION_WINDOW_CONFLICT': return `Authorization window disputed — “${asset}”`;
    case 'AUTHORIZATION_REVOKED': return `Platform authorization revoked — “${asset}”`;
    case 'AUTHORIZATION_BROADER_THAN_LICENSE': return `Account-level grant is broader than the licence — “${asset}”`;
    case 'WRONG_ACCOUNT_REDEMPTION': return `Authorization redeemed in an unnamed ad account (${input.observedAd.adAccountId})`;
    case 'ASSET_LINEAGE_MISMATCH': return `Running creative does not derive from the licensed asset — “${asset}”`;
    case 'EDIT_OUTSIDE_SCOPE': return `Creative edited beyond the permitted scope — “${asset}”`;
    case 'SPEND_CAP_EXCEEDED': return `Spend exceeded the creator-agreed cap — “${asset}”`;
    case 'GEO_OUT_OF_SCOPE': return `Delivered outside the licensed territory — “${asset}”`;
    case 'STOP_PROOF_MISSING': return `No proof of stop after the rights boundary — “${asset}”`;
    default: return `Rights exception — “${asset}”`;
  }
}

export type { Incident };
