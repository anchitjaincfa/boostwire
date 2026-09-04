/**
 * Incidents — one ROOT CAUSE, many findings.
 *
 * Codex round 3 rejected an earlier "one row per divergence" queue: an expired licence fires six
 * detectors and would have produced six red rows. It must be ONE incident with six supporting
 * findings, or the operator learns to ignore the queue.
 *
 * The fingerprint below is the exact tuple Codex specified in round 4 (Q3). Get it wrong and you
 * either merge distinct incidents or fail to dedupe.
 */
import { z } from 'zod';
import { createHash } from 'node:crypto';

export const Severity = z.enum(['SEV_0', 'SEV_1', 'SEV_2', 'SEV_3']);
export type Severity = z.infer<typeof Severity>;

export const SEVERITY_META: Record<Severity, { label: string; gate: string; action: string }> = {
  SEV_0: {
    label: 'Stop',
    gate: 'freezes every credential reveal on the deal',
    action:
      'Issue written pause-and-delete instruction, revoke handoff access, enumerate every ad and destination, notify creator + advertiser owner, preserve evidence, require proof delivery stopped.',
  },
  SEV_1: {
    label: 'Block',
    gate: 'blocks credential release and scheduled launch',
    action:
      'Assign a same-day owner. Obtain corrected authorization, amendment, acceptance or remediation before proceeding.',
  },
  SEV_2: {
    label: 'Deadline',
    gate: 'blocks scheduling beyond the safe-through boundary',
    action:
      'Show the exact safe-through boundary. Renew, extend, shorten or re-attest within one business day. Auto-escalate on lapse.',
  },
  SEV_3: {
    label: 'Advisory',
    gate: 'no gate',
    action: 'Triage normally, record a reason, fix or close.',
  },
};

/**
 * SEV-0 requires INVALID RIGHTS **plus at least one exposure predicate**.
 * Codex round 3 struck the earlier "plausibly live" wording as unfalsifiable.
 */
export const ExposurePredicate = z.enum([
  'buyer_reports_active_delivery',
  'delivery_observed_after_boundary',
  'live_before_boundary_and_stop_proof_missing',
  'confirmed_wrong_account_redemption',
]);
export type ExposurePredicate = z.infer<typeof ExposurePredicate>;

export const IncidentState = z.enum([
  'new',
  'acknowledged',
  'assigned',
  'in_remediation',
  'waiting_external',
  'mitigated_awaiting_proof',
  'resolved',
  'reopened',
]);
export type IncidentState = z.infer<typeof IncidentState>;

/**
 * SEAM GUARD (Codex round 4, W0<->W4): "W4 will map `mitigated` while the database value is
 * `mitigated_awaiting_proof`, silently dropping those incidents from every lane."
 * The lane projection below is exhaustive over IncidentState with a `never` check, so adding or
 * renaming a state is a COMPILE ERROR rather than a silently empty lane.
 */
export const Lane = z.enum([
  'stop_now',
  'due_today',
  'waiting_externally',
  'upcoming_boundaries',
  'monitoring',
]);
export type Lane = z.infer<typeof Lane>;

export const ROOT_CAUSE_CODES = [
  'LICENSE_TERM_ENDED',
  'LICENSE_NOT_YET_STARTED',
  'LICENSE_TERMINATED',
  'AUTHORIZATION_WINDOW_CONFLICT',
  'AUTHORIZATION_REVOKED',
  'AUTHORIZATION_BROADER_THAN_LICENSE',
  'DESTINATION_MISMATCH',
  'WRONG_ACCOUNT_REDEMPTION',
  'UNKNOWN_AD_CONSUMING_ASSET',
  'DUPLICATE_ADS_CONSUMING_ASSET',
  'ASSET_LINEAGE_MISMATCH',
  'EDIT_OUTSIDE_SCOPE',
  'SPEND_CAP_EXCEEDED',
  'GEO_OUT_OF_SCOPE',
  'DISCLOSURE_INADEQUATE',
  'CLAIM_UNSUBSTANTIATED',
  'MUSIC_RIGHTS_MISSING',
  'CO_RIGHTS_MISSING',
  'POST_UNAVAILABLE',
  'STOP_PROOF_MISSING',
  'RENEWAL_GAP',
  'EVIDENCE_STALE_FOR_ACTIVE_FLIGHT',
] as const;
export const RootCauseCode = z.enum(ROOT_CAUSE_CODES);
export type RootCauseCode = z.infer<typeof RootCauseCode>;

export const FINGERPRINT_VERSION = 1;

/**
 * The fingerprint tuple, verbatim from Codex round 4 Q3.
 *
 * NEVER included: severity, lane, lifecycle state, detector id, evidence ids, observation
 * timestamps, current values, finding ids, or the set of affected ads. Including any of those
 * makes an incident split every time the world moves slightly.
 */
export const FingerprintInput = z.object({
  fingerprintVersion: z.number().int(),
  tenantId: z.string().uuid(),
  rootCauseCode: RootCauseCode,
  governedSubjectType: z.enum(['licensed_asset', 'authorization', 'destination', 'observed_ad', 'creative_version']),
  governedSubjectId: z.string(),
  obligationType: z.enum(['license_term', 'authorization_grant', 'compiled_control', 'winddown_boundary']),
  obligationInstanceId: z.string(),
  remediationScopeType: z.enum(['license_term', 'authorization', 'destination_account', 'observed_ad', 'creative_version', 'spend_control']),
  remediationScopeId: z.string(),
}).strict();
export type FingerprintInput = z.infer<typeof FingerprintInput>;

/**
 * RFC 8785-style canonical JSON: keys sorted, explicit nulls, no delimiter concatenation.
 * Delimiter concatenation was explicitly rejected — "a/b" + "c" collides with "a" + "b/c".
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function fingerprint(input: FingerprintInput): string {
  const parsed = FingerprintInput.parse(input);
  return createHash('sha256').update(canonicalJson(parsed), 'utf8').digest('hex');
}

export const IncidentFinding = z.object({
  id: z.string().uuid(),
  incidentId: z.string().uuid(),
  detectorId: z.string(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()).default({}),
  observedAt: z.string().datetime(),
});
export type IncidentFinding = z.infer<typeof IncidentFinding>;

export const Incident = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  fingerprint: z.string().length(64),
  rootCauseCode: RootCauseCode,
  severity: Severity,
  state: IncidentState,
  ownerId: z.string().nullable(),
  title: z.string(),
  openedAt: z.string().datetime(),
  /** The last instant use is provably covered. Nothing may be scheduled past it. */
  safeThrough: z.string().datetime().nullable(),
  runbookDeadline: z.string().datetime().nullable(),
  exposurePredicates: z.array(ExposurePredicate).default([]),
  suppressedUntil: z.string().datetime().nullable(),
  suppressionReason: z.string().nullable(),
  resolvedAt: z.string().datetime().nullable(),
});
export type Incident = z.infer<typeof Incident>;

/**
 * Lane is a SERVER-COMPUTED PROJECTION, never a client filter.
 *
 * SEAM GUARD (Codex round 4, W0<->W4): "The lanes UI will send `lane=stop-now`; the API will filter
 * by `severity=SEV_0` or `state=new`. 'Stop now' is a contextual projection, not either field alone."
 */
export function laneOf(
  incident: Pick<Incident, 'severity' | 'state' | 'runbookDeadline' | 'suppressedUntil' | 'safeThrough'>,
  nowIso: string,
): Lane | null {
  const now = Date.parse(nowIso);

  // Suppression is honoured only for non-SEV-0, and auto-expires.
  const suppressed =
    incident.suppressedUntil !== null && Date.parse(incident.suppressedUntil) > now;
  if (suppressed && incident.severity !== 'SEV_0') return null;

  switch (incident.state) {
    case 'resolved':
      return null;
    case 'waiting_external':
      // SEV-0 never hides behind "waiting on someone else".
      return incident.severity === 'SEV_0' ? 'stop_now' : 'waiting_externally';
    case 'new':
    case 'acknowledged':
    case 'assigned':
    case 'in_remediation':
    case 'mitigated_awaiting_proof':
    case 'reopened':
      break;
    default: {
      const _exhaustive: never = incident.state;
      return _exhaustive;
    }
  }

  if (incident.severity === 'SEV_0') return 'stop_now';
  if (incident.runbookDeadline !== null && Date.parse(incident.runbookDeadline) <= now + 86_400_000) {
    return 'due_today';
  }
  if (incident.severity === 'SEV_1') return 'due_today';
  if (incident.severity === 'SEV_2') return 'upcoming_boundaries';
  return 'monitoring';
}

/** SEV-0 can never be suppressed, nor closed because an email was sent. */
export function canSuppress(incident: Pick<Incident, 'severity'>): boolean {
  return incident.severity !== 'SEV_0';
}

/**
 * Re-notify ONLY on: severity escalation, materially new scope, missed deadline, or reopen.
 * Anything else is duplicate noise and is measured by the queue-quality dashboard.
 */
export type RenotifyReason = 'severity_escalated' | 'scope_expanded' | 'deadline_missed' | 'reopened';

export function shouldRenotify(prev: Incident, next: Incident, newFindingCount: number): RenotifyReason | null {
  const rank: Record<Severity, number> = { SEV_3: 0, SEV_2: 1, SEV_1: 2, SEV_0: 3 };
  if (rank[next.severity] > rank[prev.severity]) return 'severity_escalated';
  if (prev.state === 'resolved' && next.state === 'reopened') return 'reopened';
  if (newFindingCount > 0) return 'scope_expanded';
  if (
    next.runbookDeadline !== null &&
    prev.runbookDeadline !== null &&
    Date.parse(next.runbookDeadline) < Date.parse(prev.runbookDeadline)
  ) {
    return 'deadline_missed';
  }
  return null;
}
