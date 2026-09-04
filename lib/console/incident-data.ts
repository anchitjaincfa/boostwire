import 'server-only';
import type { Sql } from 'postgres';
import { readJsonb } from '@/lib/db';
import type { Incident } from '@/lib/contract/incident';

/**
 * Loader for the single-incident page. Not part of lib/queries/console.ts because that file only
 * exports the lane/quality/evaluation loaders the contract froze — this is additional read-only
 * SQL, written to match its conventions (plain column selects, readJsonb on every jsonb column).
 */

export interface IncidentFindingRow {
  id: string;
  detectorId: string;
  summary: string;
  observedAt: string;
  /** Everything below is read out of `incident_finding.payload`, written by lib/engine/correlate.ts. */
  edgeId: string | null;
  edgeState: string | null;
  reasonCodes: string[];
  sourceClauseId: string | null;
  adKey: string | null;
}

export interface IncidentEventRow {
  id: string;
  kind: string;
  actor: string;
  at: string;
  evidenceRef: string | null;
  note: string | null;
}

export interface IncidentDetail {
  incident: Incident & { ownerName: string | null };
  findings: IncidentFindingRow[];
  events: IncidentEventRow[];
  /** Distinct `adIdentityKey()` strings (slash-delimited) this incident's findings touch. */
  affectedAdKeys: string[];
}

export async function loadIncidentDetail(
  sql: Sql,
  tenantId: string,
  incidentId: string,
): Promise<IncidentDetail | null> {
  const rows = await sql<Record<string, unknown>[]>`
    select i.id, i.tenant_id as "tenantId", i.fingerprint, i.root_cause_code as "rootCauseCode",
           i.severity, i.state, i.owner_id as "ownerId", i.title,
           i.opened_at as "openedAt", i.safe_through as "safeThrough",
           i.runbook_deadline as "runbookDeadline",
           i.exposure_predicates as "exposurePredicates",
           i.suppressed_until as "suppressedUntil", i.suppression_reason as "suppressionReason",
           i.resolved_at as "resolvedAt",
           u.display_name as "ownerName"
      from incident i
      left join app_user u on u.id = i.owner_id
     where i.tenant_id = ${tenantId} and i.id = ${incidentId}
  `;
  const row = rows[0];
  if (!row) return null;

  const findingRows = await sql<Record<string, unknown>[]>`
    select id, detector_id as "detectorId", summary, payload, observed_at as "observedAt"
      from incident_finding
     where incident_id = ${incidentId}
     order by observed_at asc
  `;
  const findings: IncidentFindingRow[] = findingRows.map((f) => {
    const payload = readJsonb<Record<string, unknown>>(f.payload ?? {}, 'incident_finding.payload');
    return {
      id: String(f.id),
      detectorId: String(f.detectorId),
      summary: String(f.summary),
      observedAt: iso(f.observedAt),
      edgeId: typeof payload.edgeId === 'string' ? payload.edgeId : null,
      edgeState: typeof payload.state === 'string' ? payload.state : null,
      reasonCodes: Array.isArray(payload.reasonCodes) ? (payload.reasonCodes as string[]) : [],
      sourceClauseId: typeof payload.sourceClauseId === 'string' ? payload.sourceClauseId : null,
      adKey: typeof payload.adKey === 'string' ? payload.adKey : null,
    };
  });

  const eventRows = await sql<Record<string, unknown>[]>`
    select id, kind, actor, at, evidence_ref as "evidenceRef", note
      from incident_event
     where incident_id = ${incidentId}
     order by at asc
  `;
  const events: IncidentEventRow[] = eventRows.map((e) => ({
    id: String(e.id),
    kind: String(e.kind),
    actor: String(e.actor),
    at: iso(e.at),
    evidenceRef: e.evidenceRef ? String(e.evidenceRef) : null,
    note: e.note ? String(e.note) : null,
  }));

  const affectedAdKeys = [...new Set(findings.map((f) => f.adKey).filter((k): k is string => k !== null))];

  return {
    incident: {
      id: String(row.id),
      tenantId: String(row.tenantId),
      fingerprint: String(row.fingerprint),
      rootCauseCode: row.rootCauseCode as Incident['rootCauseCode'],
      severity: row.severity as Incident['severity'],
      state: row.state as Incident['state'],
      ownerId: row.ownerId ? String(row.ownerId) : null,
      title: String(row.title),
      openedAt: iso(row.openedAt),
      safeThrough: row.safeThrough ? iso(row.safeThrough) : null,
      runbookDeadline: row.runbookDeadline ? iso(row.runbookDeadline) : null,
      exposurePredicates: (row.exposurePredicates as Incident['exposurePredicates']) ?? [],
      suppressedUntil: row.suppressedUntil ? iso(row.suppressedUntil) : null,
      suppressionReason: (row.suppressionReason as string | null) ?? null,
      resolvedAt: row.resolvedAt ? iso(row.resolvedAt) : null,
      ownerName: (row.ownerName as string | null) ?? null,
    },
    findings,
    events,
    affectedAdKeys,
  };
}

function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}
