import 'server-only';
import type { Sql } from 'postgres';
import { readJsonb } from '@/lib/db';
import type { EvaluationInput } from '@/lib/engine/coverage';
import type { CompiledControl } from '@/lib/contract/constraints';
import type { Attestation } from '@/lib/contract/attestation';
import type { AdIdentity } from '@/lib/contract/ids';

/**
 * Builds the ONE `EvaluationInput` for a single observed ad, so the coverage-graph page can call
 * the frozen `evaluateCoverage()` for exactly the ad named in the URL.
 *
 * `lib/queries/console.ts#loadEvaluationInputs` is shaped differently on purpose (it evaluates
 * every licensed_asset against every observed_ad in the tenant, for the batch evaluator). This
 * loader instead starts from ONE observed ad and walks forward to find the licensed asset its
 * creative claims to derive from — see the `no_lineage` branch below for what happens when no such
 * claim can be resolved. Written to match loadEvaluationInputs' query and mapping conventions
 * (readJsonb on every jsonb column, snake_case row access) so behaviour does not drift.
 */

export interface RawObservedAd {
  id: string;
  status: string;
  firstDeliveredAt: string | null;
  lastDeliveredAt: string | null;
  spendUsd: number;
  adAccountId: string;
  campaignId: string;
  adGroupId: string;
  adId: string;
  creativeVersionId: string | null;
}

export type CoverageLookup =
  | { kind: 'not_found' }
  | { kind: 'no_lineage'; observedAd: RawObservedAd }
  | { kind: 'ok'; input: EvaluationInput; clauseLabels: Record<string, string> };

export async function loadCoverageInputForAdKey(
  sql: Sql,
  tenantId: string,
  identity: AdIdentity,
): Promise<CoverageLookup> {
  const oaRows = await sql<Record<string, unknown>[]>`
    select oa.id, oa.status, oa.first_delivered_at, oa.last_delivered_at, oa.spend_usd,
           oa.ad_account_id, oa.campaign_id, oa.ad_group_id, oa.ad_id, oa.creative_version_id
      from observed_ad oa
      join import_manifest im on im.id = oa.manifest_id
     where oa.tenant_id = ${tenantId}
       and oa.ad_account_id = ${identity.adAccountId}
       and oa.campaign_id = ${identity.campaignId}
       and oa.ad_group_id = ${identity.adGroupId}
       and oa.ad_id = ${identity.adId}
     order by im.committed_at desc
     limit 1
  `;
  const oa = oaRows[0];
  if (!oa) return { kind: 'not_found' };

  const observedAd: RawObservedAd = {
    id: String(oa.id),
    status: String(oa.status),
    firstDeliveredAt: oa.first_delivered_at ? iso(oa.first_delivered_at) : null,
    lastDeliveredAt: oa.last_delivered_at ? iso(oa.last_delivered_at) : null,
    spendUsd: Number(oa.spend_usd ?? 0),
    adAccountId: String(oa.ad_account_id),
    campaignId: String(oa.campaign_id),
    adGroupId: String(oa.ad_group_id),
    adId: String(oa.ad_id),
    creativeVersionId: oa.creative_version_id ? String(oa.creative_version_id) : null,
  };

  if (!observedAd.creativeVersionId) return { kind: 'no_lineage', observedAd };

  const cvRows = await sql<Record<string, unknown>[]>`
    select id, licensed_asset_id, edits from creative_version where id = ${observedAd.creativeVersionId}
  `;
  const cv = cvRows[0];
  if (!cv || !cv.licensed_asset_id) return { kind: 'no_lineage', observedAd };

  const laRows = await sql<Record<string, unknown>[]>`
    select la.id as asset_id, la.caption, c.handle
      from licensed_asset la join creator c on c.id = la.creator_id
     where la.id = ${String(cv.licensed_asset_id)} and la.tenant_id = ${tenantId}
  `;
  const la = laRows[0];
  if (!la) return { kind: 'no_lineage', observedAd };

  // Prefer the license_term whose destination actually names this ad account; fall back to the
  // most recently created term for the asset if none matches (ASSUMPTION — see report).
  const ltRows = await sql<Record<string, unknown>[]>`
    select lt.id, lt.destination_id
      from license_term lt
      join advertiser_destination ad on ad.id = lt.destination_id
     where lt.tenant_id = ${tenantId} and lt.licensed_asset_id = ${String(la.asset_id)}
     order by (${observedAd.adAccountId} = any(ad.ad_account_ids)) desc, lt.created_at desc
     limit 1
  `;
  const lt = ltRows[0];
  if (!lt) return { kind: 'no_lineage', observedAd };

  const ltvRows = await sql<Record<string, unknown>[]>`
    select * from license_term_version
     where license_term_id = ${String(lt.id)}
     order by version_no desc
     limit 1
  `;
  const ltv = ltvRows[0];
  if (!ltv) return { kind: 'no_lineage', observedAd };

  const destRows = await sql<Record<string, unknown>[]>`
    select id, legal_entity, business_center_id, ad_account_ids
      from advertiser_destination where id = ${String(lt.destination_id)}
  `;
  const dest = destRows[0];

  const agRows = await sql<Record<string, unknown>[]>`
    select id, method, platform_revoked_at from authorization_grant
     where license_term_id = ${String(lt.id)}
     limit 1
  `;
  const ag = agRows[0];

  const controlRows = await sql<Record<string, unknown>[]>`
    select cc.obligation_instance_id, cc.license_term_version_id, cc.constraint_json,
           cc.source_clause_version_id, cl.clause_number, cl.text as clause_text
      from compiled_control cc
      join clause cl on cl.clause_version_id = cc.source_clause_version_id
     where cc.license_term_version_id = ${String(ltv.id)}
  `;
  const compiledControls: CompiledControl[] = controlRows.map((r) => ({
    obligationInstanceId: String(r.obligation_instance_id),
    licenseTermId: String(r.license_term_version_id),
    constraint: readJsonb(r.constraint_json, 'compiled_control.constraint_json'),
    sourceClauseVersionId: String(r.source_clause_version_id),
    sourceClauseNumber: String(r.clause_number),
  })) as CompiledControl[];

  const clauseLabels: Record<string, string> = {};
  for (const r of controlRows) {
    clauseLabels[String(r.source_clause_version_id)] =
      `Clause ${String(r.clause_number)} — “${String(r.clause_text)}”`;
  }

  const acceptanceRows = await sql<Record<string, unknown>[]>`
    select
      (select count(*) from acceptance_record where license_term_version_id = ${String(ltv.id)} and party = 'creator') as creator_accepted,
      (select count(*) from acceptance_record where license_term_version_id = ${String(ltv.id)} and party = 'buyer') as buyer_accepted,
      -- Counting rows is not enough: both parties must have signed the SAME snapshot of the terms.
      (select content_hash from acceptance_record where license_term_version_id = ${String(ltv.id)} and party = 'creator' limit 1) as creator_hash,
      (select content_hash from acceptance_record where license_term_version_id = ${String(ltv.id)} and party = 'buyer' limit 1) as buyer_hash
  `;
  const acc = acceptanceRows[0];

  let attestations: Attestation[] = [];
  if (ag) {
    const attRows = await sql<Record<string, unknown>[]>`
      select id, tenant_id, subject_type, subject_id, claim_key, normalized_value,
             attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref,
             observed_at, recorded_at, supersedes_id, revoked_at
        from attestation
       where tenant_id = ${tenantId} and subject_id = ${String(ag.id)}
       order by observed_at desc
    `;
    attestations = attRows.map((r) => ({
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

  const wtRows = await sql<Record<string, unknown>[]>`
    select due_at, proof_artifact_id from winddown_task
     where license_term_id = ${String(lt.id)} and closed_at is null
     limit 1
  `;
  const wt = wtRows[0];

  const input: EvaluationInput = {
    tenantId,
    licensedAssetId: String(la.asset_id),
    licensedAssetLabel: `${String(la.handle)} — "${truncate(String(la.caption), 48)}"`,
    licenseTermVersion: {
      id: String(ltv.id),
      licenseTermId: String(lt.id),
      startTrigger: ltv.start_trigger as EvaluationInput['licenseTermVersion']['startTrigger'],
      windowStart: String(ltv.window_start),
      windowEnd: String(ltv.window_end),
      endInclusive: Boolean(ltv.end_inclusive),
      controllingTimezone: String(ltv.controlling_timezone),
      contractTerminatedAt: ltv.contract_terminated_at ? iso(ltv.contract_terminated_at) : null,
      acceptedByCreator: Number(acc?.creator_accepted ?? 0) > 0,
      acceptedByBuyer: Number(acc?.buyer_accepted ?? 0) > 0,
      acceptanceHashCreator: acc?.creator_hash ? String(acc.creator_hash) : null,
      acceptanceHashBuyer: acc?.buyer_hash ? String(acc.buyer_hash) : null,
    },
    compiledControls,
    authorization: ag
      ? {
          id: String(ag.id),
          method: ag.method as EvaluationInput['authorization']['method'],
          platformRevokedAt: ag.platform_revoked_at ? iso(ag.platform_revoked_at) : null,
        }
      : // No authorization_grant row exists for this license_term (ASSUMPTION — see report: the
        // schema allows it, though seed data likely always creates one alongside a license term).
        { id: 'none', method: 'off_platform', platformRevokedAt: null },
    destination: dest
      ? {
          id: String(dest.id),
          legalEntity: String(dest.legal_entity),
          businessCenterId: String(dest.business_center_id),
          adAccountIds: (dest.ad_account_ids as string[]) ?? [],
        }
      : { id: 'none', legalEntity: 'Unknown', businessCenterId: 'unknown', adAccountIds: [] },
    observedAd: {
      id: observedAd.id,
      adAccountId: observedAd.adAccountId,
      campaignId: observedAd.campaignId,
      adGroupId: observedAd.adGroupId,
      adId: observedAd.adId,
      status: observedAd.status as EvaluationInput['observedAd']['status'],
      firstDeliveredAt: observedAd.firstDeliveredAt,
      lastDeliveredAt: observedAd.lastDeliveredAt,
      spendUsd: observedAd.spendUsd,
      creativeVersionId: observedAd.creativeVersionId,
      creativeDerivesFromAssetId: cv.licensed_asset_id ? String(cv.licensed_asset_id) : null,
      creativeEdits: readJsonb(cv.edits ?? {}, 'creative_version.edits'),
      geo: [],
    },
    attestations,
    windDown: wt
      ? { dueAt: iso(wt.due_at), proofArtifactId: wt.proof_artifact_id ? String(wt.proof_artifact_id) : null }
      : null,
  };

  return { kind: 'ok', input, clauseLabels };
}

function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}
function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}
