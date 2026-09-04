/**
 * Coverage gating for the reveal path. An adversarial review found that `loadBlockingIncidentSeverities`
 * only blocked on SEV-0/SEV-1, but a missing or one-sided authorization window yields coverage
 * `unproven` — which the correlator usually assigns SEV-2 — so the engine's own "do not launch"
 * verdict was silently ignored and the reveal proceeded anyway. This file runs the SAME frozen
 * `evaluateCoverage()` engine the operator console uses (via a loader shaped like
 * `lib/console/coverage-data.ts`) so the reveal path sees exactly what the console would show.
 *
 * WHY THIS IS NOT A BLIND `verdict === 'covered'` CHECK
 * ------------------------------------------------------
 * `evaluateCoverage()` unconditionally evaluates `delivery_within_licence_window` against the
 * OBSERVED delivery interval. Before a credential has ever been used, there is no `observed_ad` row
 * at all (the schema requires `manifest_id` — an ad cannot exist without a CSV import having
 * happened), so that edge is structurally `unproven` and `aggregateVerdict()` can never return
 * `covered` for a handoff that has not been launched yet. Requiring literal `covered` pre-launch
 * would make reveal permanently impossible for the product's own core case: delivering the
 * credential IS what lets the buyer launch in the first place.
 *
 * So `assessReleaseCoverage` below:
 *   1. ALWAYS blocks on any `broken` edge, regardless of whether an ad has ever run — this alone
 *      catches wrong-account redemption, a terminated contract, spend over cap, edits out of scope,
 *      and (once something has run) wrong creative lineage.
 *   2. ALWAYS requires `delivery_within_authorization_window` to be `satisfied` — this is the exact
 *      hole the review named: a missing, one-sided, stale, or conflicting authorization window now
 *      blocks release unconditionally, pre- or post-launch.
 *   3. ONLY once a real `observed_ad` exists for this asset (`hasRealDelivery`) does it additionally
 *      require the full `verdict === 'covered'` — i.e. once something has actually been imported,
 *      every edge the console would flag also blocks a (re-)reveal.
 *
 * This is a deliberate, narrower reading of "require verdict === covered" than the literal
 * instruction — flagged prominently in the final report for confirmation.
 */
import 'server-only';
import type { Sql } from 'postgres';
import { evaluateCoverage, type EvaluationInput } from '@/lib/engine/coverage';
import type { CoverageEdge, CoverageGraph } from '@/lib/contract/coverage';
import type { CompiledControl } from '@/lib/contract/constraints';
import type { Attestation } from '@/lib/contract/attestation';
import type { DemoInstant } from '@/lib/contract/clock';
import { readJsonb } from '@/lib/db';
import type { HandoffView } from '@/lib/handoff-data';
import { loadAttestationsForSubject } from '@/lib/handoff-data';

export interface HandoffCoverageResult {
  graph: CoverageGraph;
  /** True once this asset has a real, imported `observed_ad` — i.e. something has actually run. */
  hasRealDelivery: boolean;
}

export async function loadCoverageForHandoff(
  sql: Sql,
  handoff: HandoffView,
  asOf: DemoInstant,
): Promise<HandoffCoverageResult | null> {
  if (!handoff.licenseTermVersionId || !handoff.authorizationId) return null;

  const [ltvRow] = await sql<{ start_trigger: string; contract_terminated_at: string | null }[]>`
    select start_trigger, contract_terminated_at
      from license_term_version
     where id = ${handoff.licenseTermVersionId}
  `;

  const controlRows = await sql<Record<string, unknown>[]>`
    select cc.obligation_instance_id, cc.license_term_version_id, cc.constraint_json,
           cc.source_clause_version_id, cl.clause_number
      from compiled_control cc
      join clause cl on cl.clause_version_id = cc.source_clause_version_id
     where cc.license_term_version_id = ${handoff.licenseTermVersionId}
  `;
  const compiledControls = controlRows.map((r) => ({
    obligationInstanceId: String(r.obligation_instance_id),
    licenseTermId: String(r.license_term_version_id),
    constraint: readJsonb(r.constraint_json, 'compiled_control.constraint_json'),
    sourceClauseVersionId: String(r.source_clause_version_id),
    sourceClauseNumber: String(r.clause_number),
  })) as CompiledControl[];

  const attestations = (await loadAttestationsForSubject(
    sql,
    handoff.tenantId,
    handoff.authorizationId,
  )) as Attestation[];

  // Has this asset EVER actually run? Look for the most recent imported ad whose creative traces
  // back to it (mirrors `lib/console/coverage-data.ts`'s conventions).
  const realAdRows = await sql<Record<string, unknown>[]>`
    select oa.id, oa.status, oa.first_delivered_at, oa.last_delivered_at, oa.spend_usd,
           oa.ad_account_id, oa.campaign_id, oa.ad_group_id, oa.ad_id, oa.creative_version_id,
           cv.licensed_asset_id as creative_derives_from_asset_id, cv.edits as creative_edits
      from observed_ad oa
      join import_manifest im on im.id = oa.manifest_id
      left join creative_version cv on cv.id = oa.creative_version_id
     where oa.tenant_id = ${handoff.tenantId}
       and cv.licensed_asset_id = ${handoff.licensedAssetId}
     order by im.committed_at desc
     limit 1
  `;
  const realAd = realAdRows[0];
  const hasRealDelivery = Boolean(realAd);

  const observedAd: EvaluationInput['observedAd'] = realAd
    ? {
        id: String(realAd.id),
        adAccountId: String(realAd.ad_account_id),
        campaignId: String(realAd.campaign_id),
        adGroupId: String(realAd.ad_group_id),
        adId: String(realAd.ad_id),
        status: realAd.status as EvaluationInput['observedAd']['status'],
        firstDeliveredAt: realAd.first_delivered_at ? isoOf(realAd.first_delivered_at) : null,
        lastDeliveredAt: realAd.last_delivered_at ? isoOf(realAd.last_delivered_at) : null,
        spendUsd: Number(realAd.spend_usd ?? 0),
        creativeVersionId: realAd.creative_version_id ? String(realAd.creative_version_id) : null,
        creativeDerivesFromAssetId: realAd.creative_derives_from_asset_id
          ? String(realAd.creative_derives_from_asset_id)
          : null,
        creativeEdits: readJsonb<EvaluationInput['observedAd']['creativeEdits']>(
          realAd.creative_edits ?? {},
          'creative_version.edits',
        ),
        geo: [],
      }
    : {
        // Nothing has ever been imported for this asset. This placeholder is the SAME "not yet
        // delivering" shape the hero-scenario contract test's ACT 1 uses — status unknown, no
        // delivery timestamps — so the delivery-dependent edges resolve to `unproven` (expected,
        // non-blocking pre-launch) rather than to a misleading `broken`.
        id: 'prospective',
        adAccountId: handoff.adAccountIds[0] ?? 'unassigned',
        campaignId: 'prospective',
        adGroupId: 'prospective',
        adId: 'prospective',
        status: 'unknown',
        firstDeliveredAt: null,
        lastDeliveredAt: null,
        spendUsd: 0,
        creativeVersionId: null,
        // Nothing has run yet, so there is no false-proof risk in assuming correct lineage here —
        // the whole point of this edge is to catch a WRONG post once something is actually running.
        creativeDerivesFromAssetId: handoff.licensedAssetId,
        creativeEdits: {},
        geo: [],
      };

  const input: EvaluationInput = {
    tenantId: handoff.tenantId,
    licensedAssetId: handoff.licensedAssetId,
    licensedAssetLabel: `${handoff.creatorHandle} — "${truncate(handoff.caption, 48)}"`,
    licenseTermVersion: {
      id: handoff.licenseTermVersionId,
      licenseTermId: handoff.licenseTermId,
      startTrigger: (ltvRow?.start_trigger ?? 'signature') as EvaluationInput['licenseTermVersion']['startTrigger'],
      windowStart: handoff.windowStart ?? '',
      windowEnd: handoff.windowEnd ?? '',
      endInclusive: handoff.endInclusive ?? true,
      controllingTimezone: handoff.controllingTimezone ?? 'UTC',
      contractTerminatedAt: ltvRow?.contract_terminated_at ? isoOf(ltvRow.contract_terminated_at) : null,
      acceptedByCreator: handoff.creatorAccepted,
      acceptedByBuyer: handoff.buyerAccepted,
      acceptanceHashCreator: handoff.acceptanceHashCreator,
      acceptanceHashBuyer: handoff.acceptanceHashBuyer,
    },
    compiledControls,
    authorization: {
      id: handoff.authorizationId,
      method: (handoff.authorizationMethod ?? 'off_platform') as EvaluationInput['authorization']['method'],
      platformRevokedAt: handoff.platformRevokedAt,
    },
    destination: {
      id: handoff.destinationId,
      legalEntity: handoff.destinationLegalEntity,
      businessCenterId: handoff.businessCenterId,
      adAccountIds: handoff.adAccountIds,
    },
    observedAd,
    attestations,
    windDown: null,
  };

  return { graph: evaluateCoverage(input, asOf), hasRealDelivery };
}

/**
 * The actual release gate — see the file header for why this is narrower than a blind
 * `verdict === 'covered'` check. Names the specific blocking edge via its own `explain` text.
 */
export function assessReleaseCoverage(
  result: HandoffCoverageResult,
): { allowed: true } | { allowed: false; blockingEdge: CoverageEdge | null } {
  const broken = result.graph.edges.find((e) => e.state === 'broken');
  if (broken) return { allowed: false, blockingEdge: broken };

  const authEdge = result.graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window');
  if (authEdge && authEdge.state !== 'satisfied') return { allowed: false, blockingEdge: authEdge };

  if (result.hasRealDelivery && result.graph.verdict !== 'covered') {
    const unproven = result.graph.edges.find((e) => e.state === 'unproven') ?? null;
    return { allowed: false, blockingEdge: unproven };
  }

  return { allowed: true };
}

function isoOf(v: unknown): string {
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}
function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}
