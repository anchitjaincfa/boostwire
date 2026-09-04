/**
 * Data loading for the operator console.
 *
 * Two things this file is careful about:
 *
 *  1. `laneOf` is applied on the SERVER. Lane is a projection over severity + deadline + lifecycle
 *     state + suppression + waiting — not a column and not a client filter. Codex round 4 predicted
 *     exactly this seam: "The lanes UI will send lane=stop-now; the API will filter by
 *     severity=SEV_0 or state=new."
 *
 *  2. `loadEvaluationInputs` is the ONLY I/O in the evaluation path. Everything it returns is a
 *     plain value the pure engine can consume, so the engine stays testable without a database.
 */
import 'server-only';
import type { Sql } from 'postgres';
import { laneOf, type Incident, type Lane, type Severity } from '@/lib/contract/incident';
import type { EvaluationInput } from '@/lib/engine/coverage';
import { readJsonb } from '@/lib/db';
import type { CompiledControl } from '@/lib/contract/constraints';
import type { Attestation } from '@/lib/contract/attestation';
import type { DemoInstant } from '@/lib/contract/clock';

export interface LaneBucket {
  lane: Lane;
  title: string;
  blurb: string;
  incidents: (Incident & { findingCount: number; ownerName: string | null })[];
}

export const LANE_META: Record<Lane, { title: string; blurb: string; order: number }> = {
  stop_now: {
    title: 'Stop now',
    blurb: 'Rights are invalid and there is a defensible exposure predicate. Delivery must stop and be proven stopped.',
    order: 0,
  },
  due_today: {
    title: 'Due today',
    blurb: 'Nothing is live in breach yet, but launching or scheduling would be unsafe until this is fixed.',
    order: 1,
  },
  waiting_externally: {
    title: 'Waiting externally',
    blurb: 'Blocked on a creator or an advertiser. Still owned by us; the clock is still running.',
    order: 2,
  },
  upcoming_boundaries: {
    title: 'Upcoming boundaries',
    blurb: 'Covered right now. A hard boundary is approaching, or evidence is going stale.',
    order: 3,
  },
  monitoring: {
    title: 'Monitoring',
    blurb: 'Commercial or administrative exceptions with no present rights exposure.',
    order: 4,
  },
};

/** The Rights Control Queue: one row per INCIDENT, never one per finding. */
export async function loadLanes(sql: Sql, tenantId: string, nowIso: string): Promise<LaneBucket[]> {
  const rows = await sql<
    (Incident & { finding_count: number; owner_name: string | null })[]
  >`
    select i.id, i.tenant_id as "tenantId", i.fingerprint, i.root_cause_code as "rootCauseCode",
           i.severity, i.state, i.owner_id as "ownerId", i.title,
           i.opened_at as "openedAt", i.safe_through as "safeThrough",
           i.runbook_deadline as "runbookDeadline",
           i.exposure_predicates as "exposurePredicates",
           i.suppressed_until as "suppressedUntil", i.suppression_reason as "suppressionReason",
           i.resolved_at as "resolvedAt",
           (select count(*)::int from incident_finding f where f.incident_id = i.id) as finding_count,
           u.display_name as owner_name
      from incident i
      left join app_user u on u.id = i.owner_id
     where i.tenant_id = ${tenantId}
     order by i.opened_at desc
  `;

  const buckets = new Map<Lane, LaneBucket['incidents']>();
  for (const row of rows) {
    const lane = laneOf(row, nowIso);
    if (lane === null) continue;
    const list = buckets.get(lane) ?? [];
    list.push({ ...row, findingCount: row.finding_count, ownerName: row.owner_name });
    buckets.set(lane, list);
  }

  return (Object.keys(LANE_META) as Lane[])
    .sort((a, b) => LANE_META[a].order - LANE_META[b].order)
    .map((lane) => ({
      lane,
      title: LANE_META[lane].title,
      blurb: LANE_META[lane].blurb,
      incidents: (buckets.get(lane) ?? []).sort(bySeverityThenDeadline),
    }));
}

const SEVERITY_RANK: Record<Severity, number> = { SEV_0: 0, SEV_1: 1, SEV_2: 2, SEV_3: 3 };

function bySeverityThenDeadline(
  a: { severity: Severity; safeThrough: string | null },
  b: { severity: Severity; safeThrough: string | null },
): number {
  const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (s !== 0) return s;
  const at = a.safeThrough ? Date.parse(a.safeThrough) : Number.POSITIVE_INFINITY;
  const bt = b.safeThrough ? Date.parse(b.safeThrough) : Number.POSITIVE_INFINITY;
  return at - bt;
}

/** Queue-quality metrics — the dashboard that keeps the queue honest. */
export async function loadQueueQuality(sql: Sql, tenantId: string) {
  const [row] = await sql<
    {
      incidents: number; findings: number; unowned: number;
      renotifications: number; reopened: number; sev0_past_deadline: number;
    }[]
  >`
    select
      (select count(*)::int from incident where tenant_id = ${tenantId}) as incidents,
      (select count(*)::int from incident_finding f
         join incident i on i.id = f.incident_id where i.tenant_id = ${tenantId}) as findings,
      (select count(*)::int from incident
        where tenant_id = ${tenantId} and owner_id is null and state <> 'resolved') as unowned,
      (select count(*)::int from notification_delivery d
         join incident i on i.id = d.incident_id where i.tenant_id = ${tenantId}) as renotifications,
      (select count(*)::int from incident
        where tenant_id = ${tenantId} and state = 'reopened') as reopened,
      (select count(*)::int from incident
        where tenant_id = ${tenantId} and severity = 'SEV_0' and state <> 'resolved'
          and runbook_deadline is not null and runbook_deadline < now()) as sev0_past_deadline
  `;
  return {
    ...row,
    // The number that tells you whether correlation is working: 6 findings on 1 incident is
    // the design working; 6 incidents with 1 finding each is the failure round 3 rejected.
    findingsPerIncident: row.incidents === 0 ? 0 : Number((row.findings / row.incidents).toFixed(2)),
  };
}

/**
 * Load everything the pure engine needs for a set of assets.
 * Every jsonb column goes through `readJsonb`, which throws loudly on a double-encoded value
 * rather than handing a JSON string to code that expects an object.
 */
export async function loadEvaluationInputs(
  sql: Sql,
  tenantId: string,
  assetIds: readonly string[],
): Promise<EvaluationInput[]> {
  const rows = await sql<Record<string, unknown>[]>`
    select
      la.id            as asset_id,
      la.caption       as asset_caption,
      c.handle         as creator_handle,
      lt.id            as license_term_id,
      ltv.id           as ltv_id,
      ltv.start_trigger, ltv.window_start, ltv.window_end, ltv.end_inclusive,
      ltv.controlling_timezone, ltv.contract_terminated_at,
      ag.id            as authorization_id,
      ag.method        as authorization_method,
      ag.platform_revoked_at,
      ad.id            as destination_id,
      ad.legal_entity, ad.business_center_id, ad.ad_account_ids,
      oa.id            as observed_ad_id,
      oa.ad_account_id, oa.campaign_id, oa.ad_group_id, oa.ad_id,
      oa.status, oa.first_delivered_at, oa.last_delivered_at, oa.spend_usd,
      oa.creative_version_id,
      cv.licensed_asset_id as creative_derives_from_asset_id,
      cv.edits             as creative_edits,
      wt.due_at            as winddown_due_at,
      wt.proof_artifact_id as winddown_proof_artifact_id,
      (select count(*) from acceptance_record ar
        where ar.license_term_version_id = ltv.id and ar.party = 'creator') as creator_accepted,
      (select count(*) from acceptance_record ar
        where ar.license_term_version_id = ltv.id and ar.party = 'buyer') as buyer_accepted,
      -- Counting rows is not enough: both parties must have signed the SAME snapshot.
      (select ar.content_hash from acceptance_record ar
        where ar.license_term_version_id = ltv.id and ar.party = 'creator' limit 1) as creator_hash,
      (select ar.content_hash from acceptance_record ar
        where ar.license_term_version_id = ltv.id and ar.party = 'buyer' limit 1) as buyer_hash
    from licensed_asset la
    join creator c            on c.id = la.creator_id
    join license_term lt      on lt.licensed_asset_id = la.id
    join lateral (
      select * from license_term_version v
       where v.license_term_id = lt.id order by v.version_no desc limit 1
    ) ltv on true
    join advertiser_destination ad on ad.id = lt.destination_id
    -- CARTESIAN PRODUCT GUARD. This join was previously `oa.tenant_id = la.tenant_id`, which paired
    -- EVERY licensed asset with EVERY observed ad in the tenant. One real ad then produced a false
    -- lineage or wrong-account incident against every other asset. An observed ad belongs to the
    -- asset its creative actually derives from, and to nothing else.
    left join creative_version cv on cv.licensed_asset_id = la.id
    left join observed_ad oa on oa.creative_version_id = cv.id and oa.tenant_id = la.tenant_id
    left join authorization_grant ag on ag.license_term_id = lt.id
      -- Grants are many-to-one per term; take the newest non-revoked one deterministically rather
      -- than whichever row the planner happened to return first.
      and ag.id = (
        select ag2.id from authorization_grant ag2
         where ag2.license_term_id = lt.id
         order by (ag2.platform_revoked_at is null) desc, ag2.created_at desc
         limit 1
      )
    -- Include CLOSED wind-down tasks too: historical replay needs the proof that was submitted,
    -- and filtering to open tasks made submitted deletion evidence vanish.
    left join lateral (
      select * from winddown_task w
       where w.license_term_id = lt.id
       order by (w.closed_at is null) desc, w.due_at desc
       limit 1
    ) wt on true
    where la.tenant_id = ${tenantId}
      and (${assetIds.length === 0} or la.id = any(${sql.array(assetIds as string[])}::uuid[]))
      and oa.id is not null
  `;

  const out: EvaluationInput[] = [];
  for (const r of rows) {
    const controls = await loadControls(sql, String(r.ltv_id));
    const attestations = await loadAttestations(sql, tenantId, String(r.authorization_id));
    out.push({
      tenantId,
      licensedAssetId: String(r.asset_id),
      licensedAssetLabel: `${String(r.creator_handle)} — “${truncate(String(r.asset_caption), 48)}”`,
      licenseTermVersion: {
        id: String(r.ltv_id),
        licenseTermId: String(r.license_term_id),
        startTrigger: r.start_trigger as EvaluationInput['licenseTermVersion']['startTrigger'],
        windowStart: String(r.window_start),
        windowEnd: String(r.window_end),
        endInclusive: Boolean(r.end_inclusive),
        controllingTimezone: String(r.controlling_timezone),
        contractTerminatedAt: r.contract_terminated_at ? iso(r.contract_terminated_at) : null,
        acceptedByCreator: Number(r.creator_accepted) > 0,
        acceptedByBuyer: Number(r.buyer_accepted) > 0,
        acceptanceHashCreator: r.creator_hash ? String(r.creator_hash) : null,
        acceptanceHashBuyer: r.buyer_hash ? String(r.buyer_hash) : null,
      },
      compiledControls: controls,
      authorization: {
        id: String(r.authorization_id),
        method: r.authorization_method as EvaluationInput['authorization']['method'],
        platformRevokedAt: r.platform_revoked_at ? iso(r.platform_revoked_at) : null,
      },
      destination: {
        id: String(r.destination_id),
        legalEntity: String(r.legal_entity),
        businessCenterId: String(r.business_center_id),
        adAccountIds: (r.ad_account_ids as string[]) ?? [],
      },
      observedAd: {
        id: String(r.observed_ad_id),
        adAccountId: String(r.ad_account_id),
        campaignId: String(r.campaign_id),
        adGroupId: String(r.ad_group_id),
        adId: String(r.ad_id),
        status: r.status as EvaluationInput['observedAd']['status'],
        firstDeliveredAt: r.first_delivered_at ? iso(r.first_delivered_at) : null,
        lastDeliveredAt: r.last_delivered_at ? iso(r.last_delivered_at) : null,
        spendUsd: Number(r.spend_usd ?? 0),
        creativeVersionId: r.creative_version_id ? String(r.creative_version_id) : null,
        creativeDerivesFromAssetId: r.creative_derives_from_asset_id
          ? String(r.creative_derives_from_asset_id)
          : null,
        creativeEdits: readJsonb(r.creative_edits ?? {}, 'creative_version.edits'),
        geo: [],
      },
      attestations,
      windDown: r.winddown_due_at
        ? {
            dueAt: iso(r.winddown_due_at),
            proofArtifactId: r.winddown_proof_artifact_id ? String(r.winddown_proof_artifact_id) : null,
          }
        : null,
    });
  }
  return out;
}

async function loadControls(sql: Sql, ltvId: string): Promise<CompiledControl[]> {
  const rows = await sql<Record<string, unknown>[]>`
    select cc.obligation_instance_id, cc.license_term_version_id, cc.constraint_json,
           cc.source_clause_version_id, cl.clause_number
      from compiled_control cc
      join clause cl on cl.clause_version_id = cc.source_clause_version_id
     where cc.license_term_version_id = ${ltvId}
  `;
  return rows.map((r) => ({
    obligationInstanceId: String(r.obligation_instance_id),
    licenseTermId: String(r.license_term_version_id),
    constraint: readJsonb(r.constraint_json, 'compiled_control.constraint_json'),
    sourceClauseVersionId: String(r.source_clause_version_id),
    sourceClauseNumber: String(r.clause_number),
  })) as CompiledControl[];
}

async function loadAttestations(sql: Sql, tenantId: string, subjectId: string): Promise<Attestation[]> {
  const rows = await sql<Record<string, unknown>[]>`
    select id, tenant_id, subject_type, subject_id, claim_key, normalized_value,
           attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref,
           observed_at, recorded_at, supersedes_id, revoked_at
      from attestation
     where tenant_id = ${tenantId} and subject_id = ${subjectId}
     order by observed_at desc
  `;
  return rows.map((r) => ({
    id: String(r.id),
    tenantId: String(r.tenant_id),
    subjectType: String(r.subject_type),
    subjectId: String(r.subject_id),
    claimKey: r.claim_key,
    normalizedValue: readJsonb(r.normalized_value, 'attestation.normalized_value'),
    attestingParty: r.attesting_party,
    attestorId: String(r.attestor_id),
    recordedByActorId: String(r.recorded_by_actor_id),
    method: r.method,
    evidenceRef: r.evidence_ref ? String(r.evidence_ref) : null,
    observedAt: iso(r.observed_at),
    recordedAt: iso(r.recorded_at),
    supersedesId: r.supersedes_id ? String(r.supersedes_id) : null,
    revokedAt: r.revoked_at ? iso(r.revoked_at) : null,
  })) as Attestation[];
}

function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}
function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

export type { DemoInstant };
