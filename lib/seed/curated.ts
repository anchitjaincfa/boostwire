/**
 * Hand-authored curated scenarios: the hero story, exactly three SEV-0 incidents (two more
 * besides the hero's), and a handful of date/boundary fixtures.
 *
 * These are DETERMINISTIC but not RNG-driven — every id is derived from a stable label via
 * `cid()` (sha256-based), and every date is computed relative to `demoNow` via plain arithmetic
 * or the frozen `resolveWindow` helper, so the same `demoNow` always reproduces the same
 * scenario.
 *
 * Brands and destinations are REUSED from the generated background corpus (passed in), never
 * invented here — the task's brand-count target is ~4, and reusing them is also what makes
 * "reused destinations and agencies" true rather than merely claimed.
 *
 * Every record built here has a matching entry in `manifest`, consumed by SCENARIO_MANIFEST.ts.
 */
import { createHash } from 'node:crypto';

import { demoCredential } from '@/lib/contract/tenant';
import { resolveWindow } from '@/lib/contract/time';
import { clauseVersionId, obligationInstanceId } from '@/lib/contract/constraints';
import { fingerprint, FINGERPRINT_VERSION } from '@/lib/contract/incident';
import { forkRng, uuidFrom } from './rng';
import { simulateMetrics } from './metrics';

import type {
  AdvertiserDestinationRow,
  BrandRow,
  CuratedCorpus,
  ScenarioManifestEntry,
} from './types';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const iso = (ms: number): string => new Date(Math.round(ms)).toISOString();
const bare = (ms: number): string => new Date(Math.round(ms)).toISOString().slice(0, 10);

/** Stable, human-legible, deterministic id — sha256 of a namespaced label, shaped as a v4 UUID. */
function cid(label: string): string {
  const h = createHash('sha256').update(`boostwire-curated:${label}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Deterministic pseudo-digit string for platform ids — hash-based, no RNG dependency. */
function digits(label: string, len: number): string {
  const h = createHash('sha256').update(`curated-digits:${label}`).digest('hex');
  let s = '';
  for (let i = 0; i < len; i++) s += (parseInt(h[i % h.length], 16) % 10).toString();
  return s[0] === '0' ? `9${s.slice(1)}` : s;
}

function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

export function buildCurated(
  demoNow: string,
  tenantId: string,
  brands: BrandRow[],
  destinations: AdvertiserDestinationRow[],
): CuratedCorpus {
  const demoNowMs = Date.parse(demoNow);
  const daysAgo = (n: number) => demoNowMs - n * DAY_MS;

  const brandByName = (name: string): BrandRow => {
    const b = brands.find((x) => x.name === name);
    if (!b) throw new Error(`buildCurated: expected background brand "${name}" to exist`);
    return b;
  };
  const destinationFor = (brandId: string): AdvertiserDestinationRow => {
    const d = destinations.find((x) => x.brand_id === brandId);
    if (!d) throw new Error(`buildCurated: no destination found for brand ${brandId}`);
    return d;
  };

  const corpus: CuratedCorpus = {
    appUsers: [],
    brands: [],
    destinations: [],
    creators: [],
    licensedAssets: [],
    creativeVersions: [],
    metricSnapshots: [],
    licenseTerms: [],
    licenseTermVersions: [],
    clauses: [],
    compiledControls: [],
    acceptanceRecords: [],
    authorizationGrants: [],
    attestations: [],
    evidenceArtifacts: [],
    importManifests: [],
    observedAds: [],
    incidents: [],
    incidentFindings: [],
    incidentEvents: [],
    winddownTasks: [],
    magicLinks: [],
    destinationMembers: [],
    handoffs: [],
    briefs: [],
    sourcedPosts: [],
    offers: [],
    shortlists: [],
    shortlistItems: [],
    dealStageByAssetId: {},
    deliveredCount: 0,
    manifest: [],
  };

  const note = (entry: ScenarioManifestEntry) => corpus.manifest.push(entry);

  // A single dedicated operator owns every curated incident, so the demo has one consistent
  // "trust & safety lead" character across the hand-authored story.
  const opsLeadId = cid('appuser.ops-lead');
  corpus.appUsers.push({
    id: opsLeadId, tenant_id: tenantId, email: 'priya.ostrander@boostwire.example',
    display_name: 'Priya Ostrander', role: 'operator', password_hash: null, created_at: iso(daysAgo(500)),
  });
  note({ id: opsLeadId, entity: 'app_user', label: 'Curated incident owner — Priya Ostrander', note: 'Single consistent owner for every hand-authored incident, so the demo reads as one operator running the desk rather than a random assignment.' });

  const addClauseAndControl = (params: {
    licenseTermId: string; licenseTermVersionId: string; clauseNumber: string; text: string;
    constraint: Parameters<typeof obligationInstanceId>[1]; createdAt: string;
  }) => {
    const cvid = clauseVersionId(params.clauseNumber, params.text);
    if (!corpus.clauses.some((c) => c.clause_version_id === cvid)) {
      corpus.clauses.push({ clause_version_id: cvid, tenant_id: tenantId, clause_number: params.clauseNumber, text: params.text });
    }
    const obligationId = obligationInstanceId(params.licenseTermId, params.constraint);
    corpus.compiledControls.push({
      obligation_instance_id: obligationId, tenant_id: tenantId,
      license_term_version_id: params.licenseTermVersionId, constraint_json: params.constraint,
      source_clause_version_id: cvid, created_at: params.createdAt,
    });
    return obligationId;
  };

  // =========================================================================================
  // HERO SCENARIO
  //   30-day grant -> buyer observes only 7 -> conflicting attestations block launch (SEV-1)
  //   -> corrected authorization clears it -> flight goes live -> renewal outreach fails ->
  //   coverage expires -> ONE incident enumerates two duplicate ads across two campaigns (SEV-0)
  //   -> proof-of-deletion closes it.
  // =========================================================================================
  {
    const brand = brandByName('Ferro Fitness');
    const destination = destinationFor(brand.id);

    const creatorId = cid('hero.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'zara.lindqvist', display_name: 'Zara Lindqvist',
      followers: 88_000, baseline_er: 0.041, locale: 'en-US', timezone: 'America/Los_Angeles',
      category: 'fitness', is_minor: false, email: 'zara.lindqvist@creatormail.example',
      created_at: iso(daysAgo(300)),
    });
    note({ id: creatorId, entity: 'creator', label: 'Hero scenario — Zara Lindqvist', note: 'Hand-authored creator for the hero scenario: a 30-day licence whose authorization window is under-observed by the buyer, driving the whole story.' });

    const assetId = cid('hero.asset');
    const postedAtMs = daysAgo(100);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@zara.lindqvist/video/${digits('hero.asset.videoid', 19)}`,
      caption: '30-day mobility flow that finally fixed my hip pain during squats. Not medical advice, just what worked for me.',
      posted_at: iso(postedAtMs), duration_s: 42, music_source: 'commercial_library', features_minor: false,
      created_at: iso(postedAtMs + HOUR_MS),
    });
    note({ id: assetId, entity: 'licensed_asset', label: 'Hero scenario — mobility flow post', note: 'The single asset the entire hero narrative revolves around. Commercial-library music and a hedged caption deliberately avoid tripping the screening detectors — this scenario is about the authorization-window diff, not content screening.' });

    const licenseTermId = cid('hero.licenseterm');
    const windowStartMs = daysAgo(75);
    // INCLUSIVE END: a 30-day grant running from day 0 ends on day 29, not day 30. Adding 30 days
    // to an end_inclusive window produces 31 days — the exact off-by-one the three-clock model
    // exists to make visible, and it was sitting in the hero scenario.
    const windowEndMs = windowStartMs + 29 * DAY_MS; // the FULL 30-day grant, inclusive of both ends
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = bare(windowEndMs);
    corpus.licenseTerms.push({
      id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id,
      creator_id: creatorId, created_at: iso(windowStartMs),
    });
    const v1Id = cid('hero.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'signature',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true,
      controlling_timezone: 'America/Los_Angeles', contract_terminated_at: null, price_usd: 4200,
      effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    note({ id: v1Id, entity: 'license_term_version', label: 'Hero scenario — 30-day grant', note: 'Creator grants exactly 30 days (signature-triggered, inclusive end, America/Los_Angeles). This is the "creator declares 30 days" side of the diff.' });

    // The compiled time control's own obligation id is intentionally NOT used as the incident
    // fingerprint's obligationInstanceId below — the real engine (lib/engine/correlate.ts#
    // scopeFor()) uses the license_term id directly for LICENSE_TERM_ENDED. Still compiled here
    // so compiled_control/clause rows exist for the coverage graph to read.
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '1.1',
      text: `Licensed use runs from ${windowStartBare} through ${windowEndBare}, inclusive, America/Los_Angeles time.`,
      constraint: { k: 'time', start: windowStartBare, end: windowEndBare, inclusive: true, tz: 'America/Los_Angeles' },
      createdAt: iso(windowStartMs),
    });
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '2.1',
      text: `Use is authorized only in the named destination account(s) of ${destination.legal_entity}.`,
      constraint: { k: 'advertiser', legalEntity: destination.legal_entity, businessCenterId: destination.business_center_id, adAccountIds: destination.ad_account_ids },
      createdAt: iso(windowStartMs),
    });

    const contentHash = sha256(`${v1Id}|${windowStartBare}|${windowEndBare}|4200`);
    corpus.acceptanceRecords.push(
      { id: cid('hero.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Zara Lindqvist', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:hero.creator').slice(0, 32) },
      { id: cid('hero.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + DAY_MS), ip_hash: sha256('ip:hero.destination').slice(0, 32) },
    );

    const authorizedAtMs = windowStartMs + 2 * DAY_MS;
    const authorizationId = cid('hero.authorization');
    corpus.authorizationGrants.push({
      id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code',
      credentialPlain: demoCredential(1001), platform_revoked_at: null, created_at: iso(authorizedAtMs),
    });

    // Creator's correct attestation: the full 30 days.
    corpus.attestations.push({
      id: cid('hero.attestation.creator1'), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_end', normalized_value: windowEndBare, attesting_party: 'creator',
      attestor_id: creatorId, recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation', evidence_ref: null,
      observed_at: iso(authorizedAtMs), recorded_at: iso(authorizedAtMs), supersedes_id: null, revoked_at: null,
    });
    note({ id: authorizationId, entity: 'authorization_grant', label: 'Hero scenario — spark authorization', note: 'The one authorization both parties attest about with different values — the central artifact of the diff.' });

    // Buyer's WRONG import: only 7 days observed.
    const wrongImportAtMs = authorizedAtMs + 3 * DAY_MS;
    const wrongWindowEndBare = bare(windowStartMs + 7 * DAY_MS);
    const wrongEvidenceId = cid('hero.evidence.wrongimport');
    corpus.evidenceArtifacts.push({
      id: wrongEvidenceId, tenant_id: tenantId, sha256: sha256(`wrong-import:${assetId}`),
      filename: `tiktok-ads-manager-spark-export_ferro-fitness_${bare(wrongImportAtMs)}.csv`,
      content_type: 'text/csv', byte_size: 2114, uploaded_by: 'buyer-ops', uploaded_at: iso(wrongImportAtMs),
    });
    const wrongAttestationId = cid('hero.attestation.buyer1');
    corpus.attestations.push({
      id: wrongAttestationId, tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_end', normalized_value: wrongWindowEndBare, attesting_party: 'buyer',
      attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'csv_import', evidence_ref: wrongEvidenceId,
      observed_at: iso(wrongImportAtMs), recorded_at: iso(wrongImportAtMs), supersedes_id: null, revoked_at: null,
    });
    note({ id: wrongAttestationId, entity: 'attestation', label: 'Hero scenario — buyer\'s 7-day (wrong) import', note: 'Buyer imports the Ads Manager export and reads the authorization as expiring after only 7 days — genuinely differing normalized_value for claim key authorization.window_end, exactly as the task specifies.' });

    const conflictIncidentId = cid('hero.incident.conflict');
    const conflictFp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'AUTHORIZATION_WINDOW_CONFLICT',
      governedSubjectType: 'authorization', governedSubjectId: authorizationId, obligationType: 'authorization_grant',
      obligationInstanceId: authorizationId, remediationScopeType: 'authorization', remediationScopeId: authorizationId,
    });
    const correctedAtMs = wrongImportAtMs + DAY_MS;
    corpus.incidents.push({
      id: conflictIncidentId, tenant_id: tenantId, fingerprint: conflictFp, root_cause_code: 'AUTHORIZATION_WINDOW_CONFLICT',
      severity: 'SEV_1', state: 'resolved', owner_id: opsLeadId,
      title: 'Authorization window conflict — Zara Lindqvist × Ferro Fitness',
      opened_at: iso(wrongImportAtMs), safe_through: null, runbook_deadline: iso(wrongImportAtMs + DAY_MS),
      exposure_predicates: [], suppressed_until: null, suppression_reason: null, resolved_at: iso(correctedAtMs),
      // Matches lib/engine/correlate.ts#scopeFor(): AUTHORIZATION_WINDOW_CONFLICT governs the
      // authorization itself, not the licensed asset or the ad.
      governed_subject_type: 'authorization', governed_subject_id: authorizationId,
    });
    corpus.incidentFindings.push({
      id: cid('hero.finding.conflict'),
      incident_id: conflictIncidentId,
      // Real predicate name (lib/engine/coverage.ts / correlate.ts#PREDICATE_ROOT_CAUSE) —
      // detector_id is always the coverage-edge predicate that failed, never a made-up label.
      detector_id: 'delivery_within_authorization_window',
      summary: `Creator attests authorization.window_end = ${windowEndBare}; buyer's CSV import attests ${wrongWindowEndBare}. Values conflict — launch blocked pending resolution.`,
      payload: { claimKey: 'authorization.window_end', creatorValue: windowEndBare, buyerValue: wrongWindowEndBare },
      observed_at: iso(wrongImportAtMs),
    });
    corpus.incidentEvents.push(
      { id: cid('hero.event.conflict.opened'), incident_id: conflictIncidentId, kind: 'opened', actor: 'system:evaluator', at: iso(wrongImportAtMs), evidence_ref: wrongEvidenceId, note: 'Two-sided attestation diff on authorization.window_end blocks launch.' },
      { id: cid('hero.event.conflict.resolved'), incident_id: conflictIncidentId, kind: 'resolved', actor: 'operator', at: iso(correctedAtMs), evidence_ref: null, note: 'Buyer re-imported a corrected export; the corrected attestation now agrees with the creator.' },
    );
    note({ id: conflictIncidentId, entity: 'incident', label: 'Hero scenario — SEV-1 window-conflict incident', note: 'Exercises assess()/presentationLabel() -> "conflicting" and the coverage-graph rule that a conflict is `unproven`, never `broken`, yet still blocks launch. Resolved once the corrected attestation supersedes the wrong one.' });

    // Corrected import.
    const correctedEvidenceId = cid('hero.evidence.correctedimport');
    corpus.evidenceArtifacts.push({
      id: correctedEvidenceId, tenant_id: tenantId, sha256: sha256(`corrected-import:${assetId}`),
      filename: `tiktok-ads-manager-spark-export-CORRECTED_ferro-fitness_${bare(correctedAtMs)}.csv`,
      content_type: 'text/csv', byte_size: 2140, uploaded_by: 'buyer-ops', uploaded_at: iso(correctedAtMs),
    });
    corpus.attestations.push({
      id: cid('hero.attestation.buyer2'), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_end', normalized_value: windowEndBare, attesting_party: 'buyer',
      attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'csv_import', evidence_ref: correctedEvidenceId,
      observed_at: iso(correctedAtMs), recorded_at: iso(correctedAtMs), supersedes_id: wrongAttestationId, revoked_at: null,
    });

    // Flight goes live.
    const importedAtMs = correctedAtMs + 6 * HOUR_MS;
    const manifestId = cid('hero.importmanifest');
    corpus.importManifests.push({
      id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: correctedEvidenceId,
      dialect: 'tiktok_ads_manager_v3', row_count: 1, committed_at: iso(importedAtMs),
    });
    const creativeVersionId = cid('hero.creativeversion');
    corpus.creativeVersions.push({
      id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: assetId,
      observed_label: `Ads Manager creative — zara.lindqvist — ${bare(importedAtMs)}`, edits: {}, created_at: iso(importedAtMs),
    });

    // Renewal outreach fails: NO v2 license_term_version is ever created. The absence is the gap.
    note({ id: `${licenseTermId}#renewal-gap`, entity: 'license_term', label: 'Hero scenario — renewal outreach fails (no row)', note: 'Deliberately absent: no license_term_version v2 exists. Renewal outreach around the boundary got no response, so coverage simply expires on schedule — this is represented by the absence of a renewal, not a database row.' });

    const ad1Id = cid('hero.ad1');
    const ad1AccountId = destination.ad_account_ids[0];
    const ad1CampaignId = digits('hero.ad1.campaign', 19);
    // NOTE: this whole corpus is a snapshot AS OF demoNow. Proof of deletion (below) is dated
    // before demoNow, so both ads' CURRENT status is already 'deleted' — that is what "closes"
    // the incident. Their history (first/last delivered) still shows the violation window.
    corpus.observedAds.push({
      id: ad1Id, tenant_id: tenantId, manifest_id: manifestId, ad_account_id: ad1AccountId,
      campaign_id: ad1CampaignId, ad_group_id: digits('hero.ad1.adgroup', 19), ad_id: digits('hero.ad1.adid', 19),
      creative_version_id: creativeVersionId, status: 'deleted', first_delivered_at: iso(importedAtMs),
      last_delivered_at: iso(daysAgo(3)), // still delivering right up until shortly before deletion
      spend_usd: 18_420.5, impressions: 2_150_000, clicks: 26_800, conversions: 980,
    });

    // Coverage expires at windowEndMs. A SECOND ad, in a DIFFERENT campaign, also consumes the
    // asset — and both were still delivering after the boundary. This is the violation the
    // background generator deliberately never produces.
    const ad2Id = cid('hero.ad2');
    const ad2CampaignId = digits('hero.ad2.campaign', 19);
    corpus.observedAds.push({
      id: ad2Id, tenant_id: tenantId, manifest_id: manifestId, ad_account_id: ad1AccountId,
      campaign_id: ad2CampaignId, ad_group_id: digits('hero.ad2.adgroup', 19), ad_id: digits('hero.ad2.adid', 19),
      creative_version_id: creativeVersionId, status: 'deleted',
      first_delivered_at: iso(windowEndMs - 5 * DAY_MS), last_delivered_at: iso(daysAgo(3)),
      spend_usd: 6_150.75, impressions: 640_000, clicks: 7_100, conversions: 240,
    });

    const detectedAtMs = windowEndMs + 2 * DAY_MS;
    const duplicateIncidentId = cid('hero.incident.duplicateads');
    // ROOT CAUSE: the real engine (w0/tests/contract/hero-scenario.test.ts, Act 3) emits
    // `LICENSE_TERM_ENDED` for this exact scenario — NOT a dedicated "duplicate ads" root cause.
    // The "duplicate ads" part of the story is that TWO observed ads independently correlate to
    // the SAME fingerprint (dedup on the licence-term boundary, not the ad ids) and both exposure
    // predicates fire together: rights are invalid (delivery after the boundary) AND the buyer's
    // own attestation still reports active delivery.
    const duplicateFp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'LICENSE_TERM_ENDED',
      governedSubjectType: 'licensed_asset', governedSubjectId: assetId, obligationType: 'license_term',
      // Scope is the LICENCE-TERM BOUNDARY, never the ad ids — matches
      // lib/engine/correlate.ts#scopeFor()'s `input.licenseTermVersion.licenseTermId` exactly
      // (the LICENSE TERM id, not a compiled control's obligation id and not the version id), so
      // this stays stable across a renewal (new license_term_version, same license_term_id).
      obligationInstanceId: licenseTermId, remediationScopeType: 'license_term', remediationScopeId: licenseTermId,
    });
    const proofAtMs = daysAgo(2);
    corpus.incidents.push({
      id: duplicateIncidentId, tenant_id: tenantId, fingerprint: duplicateFp, root_cause_code: 'LICENSE_TERM_ENDED',
      severity: 'SEV_0', state: 'resolved', owner_id: opsLeadId,
      title: 'Two ads still consuming an expired asset — Zara Lindqvist × Ferro Fitness',
      opened_at: iso(detectedAtMs), safe_through: iso(windowEndMs), runbook_deadline: iso(detectedAtMs + DAY_MS),
      exposure_predicates: ['delivery_observed_after_boundary', 'buyer_reports_active_delivery'],
      suppressed_until: null, suppression_reason: null,
      resolved_at: iso(proofAtMs),
      governed_subject_type: 'licensed_asset', governed_subject_id: assetId,
    });
    // TWO findings, TWO DISTINCT detector ids (unique(incident_id, detector_id) forbids reusing
    // one) — both real coverage-graph predicate names (lib/engine/coverage.ts /
    // correlate.ts#PREDICATE_ROOT_CAUSE), not made-up labels: ad1 is the delivery-past-the-window
    // finding, ad2 is the missing-stop-proof finding — together they are why this is SEV-0 with
    // both exposure predicates present.
    corpus.incidentFindings.push(
      { id: cid('hero.finding.ad1'), incident_id: duplicateIncidentId, detector_id: 'delivery_within_licence_window',
        summary: `Ad ${digits('hero.ad1.adid', 19)} in campaign ${ad1CampaignId} is still delivering ${Math.round((detectedAtMs - windowEndMs) / DAY_MS)} days after the licence window ended (${windowEndBare}).`,
        payload: { adId: digits('hero.ad1.adid', 19), campaignId: ad1CampaignId, adAccountId: ad1AccountId }, observed_at: iso(detectedAtMs) },
      { id: cid('hero.finding.ad2'), incident_id: duplicateIncidentId, detector_id: 'consuming_ads_provably_stopped',
        summary: `A SECOND ad, ${digits('hero.ad2.adid', 19)} in a different campaign (${ad2CampaignId}), is also still delivering against the same asset after the licence window ended (${windowEndBare}) — no stop proof on file for either ad at detection time.`,
        payload: { adId: digits('hero.ad2.adid', 19), campaignId: ad2CampaignId, adAccountId: ad1AccountId }, observed_at: iso(detectedAtMs) },
    );
    corpus.incidentEvents.push(
      { id: cid('hero.event.dup.opened'), incident_id: duplicateIncidentId, kind: 'opened', actor: 'system:evaluator', at: iso(detectedAtMs), evidence_ref: null, note: 'Boundary-triggered re-evaluation found two ads still consuming this asset after coverage expired. Pause-and-delete instruction issued.' },
    );
    note({ id: duplicateIncidentId, entity: 'incident', label: 'Hero scenario — SEV-0 duplicate-ads incident', note: 'ONE incident (rootCauseCode LICENSE_TERM_ENDED, matching w0/tests/contract/hero-scenario.test.ts Act 3 exactly), deduped by the fingerprint tuple (rootCauseCode + governedSubjectId + the license_term id as obligationInstanceId + license_term remediation scope — deliberately NOT the ad ids), with two findings carrying genuinely distinct detector ids (delivery_within_licence_window, consuming_ads_provably_stopped), one per duplicate ad across two campaigns, and BOTH exposure predicates present together.' });

    // Proof of deletion closes it.
    const proofEvidenceId = cid('hero.evidence.proofdeletion');
    corpus.evidenceArtifacts.push({
      id: proofEvidenceId, tenant_id: tenantId, sha256: sha256(`proof-of-deletion:${assetId}`),
      filename: `tiktok-ads-manager-deleted-confirmation_ferro-fitness_${bare(proofAtMs)}.png`,
      content_type: 'image/png', byte_size: 480_112, uploaded_by: 'buyer-ops', uploaded_at: iso(proofAtMs),
    });
    corpus.attestations.push({
      id: cid('hero.attestation.winddown'), tenant_id: tenantId, subject_type: 'license_term', subject_id: licenseTermId,
      claim_key: 'winddown.all_consuming_ads_deleted', normalized_value: true, attesting_party: 'buyer',
      attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'screenshot', evidence_ref: proofEvidenceId,
      observed_at: iso(proofAtMs), recorded_at: iso(proofAtMs), supersedes_id: null, revoked_at: null,
    });
    corpus.incidentEvents.push({ id: cid('hero.event.dup.resolved'), incident_id: duplicateIncidentId, kind: 'resolved', actor: 'operator', at: iso(proofAtMs), evidence_ref: proofEvidenceId, note: 'Proof of deletion received for both ads; verified no further delivery.' });

    const winddownId = cid('hero.winddown');
    corpus.winddownTasks.push({
      id: winddownId, tenant_id: tenantId, license_term_id: licenseTermId, owner_id: opsLeadId,
      due_at: iso(detectedAtMs + DAY_MS), acknowledged_at: iso(detectedAtMs + 12 * HOUR_MS),
      proof_artifact_id: proofEvidenceId, closed_at: iso(proofAtMs),
    });

    corpus.dealStageByAssetId[assetId] = 'expired';
  }

  // =========================================================================================
  // SEV-0 #2 — wrong-account redemption (resolved)
  // =========================================================================================
  {
    const brand = brandByName('Solene Home');
    const destination = destinationFor(brand.id);
    const creatorId = cid('sev0b.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'marisol.fenwick', display_name: 'Marisol Fenwick',
      followers: 45_000, baseline_er: 0.052, locale: 'en-US', timezone: 'America/Chicago',
      category: 'home', is_minor: false, email: 'marisol.fenwick@creatormail.example',
      created_at: iso(daysAgo(260)),
    });
    const assetId = cid('sev0b.asset');
    const postedAtMs = daysAgo(50);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@marisol.fenwick/video/${digits('sev0b.asset.videoid', 19)}`,
      caption: 'The shelf styling swap that finally made this corner feel finished.',
      posted_at: iso(postedAtMs), duration_s: 28, music_source: 'original', features_minor: false, created_at: iso(postedAtMs + HOUR_MS),
    });

    const licenseTermId = cid('sev0b.licenseterm');
    const windowStartMs = daysAgo(25);
    const windowEndMs = windowStartMs + 45 * DAY_MS;
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = bare(windowEndMs);
    corpus.licenseTerms.push({ id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id, creator_id: creatorId, created_at: iso(windowStartMs) });
    const v1Id = cid('sev0b.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'signature',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true, controlling_timezone: 'America/Chicago',
      contract_terminated_at: null, price_usd: 2600, effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '2.1',
      text: `Use is authorized only in the named destination account(s) of ${destination.legal_entity}.`,
      constraint: { k: 'advertiser', legalEntity: destination.legal_entity, businessCenterId: destination.business_center_id, adAccountIds: destination.ad_account_ids },
      createdAt: iso(windowStartMs),
    });
    const contentHash = sha256(`${v1Id}|sev0b`);
    corpus.acceptanceRecords.push(
      { id: cid('sev0b.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Marisol Fenwick', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:sev0b.creator').slice(0, 32) },
      { id: cid('sev0b.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + DAY_MS), ip_hash: sha256('ip:sev0b.destination').slice(0, 32) },
    );
    const authorizedAtMs = windowStartMs + 2 * DAY_MS;
    const authorizationId = cid('sev0b.authorization');
    const redeemedAtMs = authorizedAtMs + DAY_MS;
    corpus.authorizationGrants.push({
      id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code',
      credentialPlain: demoCredential(1002), platform_revoked_at: iso(redeemedAtMs + 4 * DAY_MS), created_at: iso(authorizedAtMs),
    });

    // The agency of record redeemed the code into an ad account that is NOT one of the
    // destination's named accounts — a structural fact, directly observable in the import.
    const wrongAccountId = digits('sev0b.wrongaccount', 19);
    const manifestId = cid('sev0b.importmanifest');
    const evidenceId = cid('sev0b.evidence.import');
    corpus.evidenceArtifacts.push({
      id: evidenceId, tenant_id: tenantId, sha256: sha256(`sev0b-import:${assetId}`),
      filename: `tiktok-ads-manager-spark-export_solene-home_${bare(redeemedAtMs)}.csv`,
      content_type: 'text/csv', byte_size: 1980, uploaded_by: 'buyer-ops', uploaded_at: iso(redeemedAtMs),
    });
    corpus.importManifests.push({ id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: evidenceId, dialect: 'tiktok_ads_manager_v3', row_count: 1, committed_at: iso(redeemedAtMs) });
    const creativeVersionId = cid('sev0b.creativeversion');
    corpus.creativeVersions.push({ id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: assetId, observed_label: `Ads Manager creative — marisol.fenwick — ${bare(redeemedAtMs)}`, edits: {}, created_at: iso(redeemedAtMs) });
    const adId = cid('sev0b.ad1');
    const adGroupId = digits('sev0b.ad1.adgroup', 19);
    const adIdStr = digits('sev0b.ad1.adid', 19);
    const campaignId = digits('sev0b.ad1.campaign', 19);
    corpus.observedAds.push({
      id: adId, tenant_id: tenantId, manifest_id: manifestId, ad_account_id: wrongAccountId, campaign_id: campaignId,
      ad_group_id: adGroupId, ad_id: adIdStr, creative_version_id: creativeVersionId, status: 'paused',
      first_delivered_at: iso(redeemedAtMs + HOUR_MS), last_delivered_at: iso(redeemedAtMs + 3 * DAY_MS),
      spend_usd: 4_120, impressions: 410_000, clicks: 5_200, conversions: 140,
    });

    const detectedAtMs = redeemedAtMs + 3 * DAY_MS;
    const resolvedAtMs = redeemedAtMs + 4 * DAY_MS;
    const incidentId = cid('sev0b.incident');
    // Matches lib/engine/correlate.ts#scopeFor() for WRONG_ACCOUNT_REDEMPTION exactly: the
    // governed subject is the DESTINATION (not the observed ad), the obligation is the
    // destination's compiled advertiser-account control, and the remediation scope is the
    // OFFENDING account — every ad inside it is a finding on this one incident, not its own.
    const fp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'WRONG_ACCOUNT_REDEMPTION',
      governedSubjectType: 'destination', governedSubjectId: destination.id, obligationType: 'compiled_control',
      obligationInstanceId: destination.id, remediationScopeType: 'destination_account', remediationScopeId: wrongAccountId,
    });
    corpus.incidents.push({
      id: incidentId, tenant_id: tenantId, fingerprint: fp, root_cause_code: 'WRONG_ACCOUNT_REDEMPTION', severity: 'SEV_0',
      state: 'resolved', owner_id: opsLeadId, title: 'Spark code redeemed into an unauthorized ad account — Marisol Fenwick × Solene Home',
      opened_at: iso(detectedAtMs), safe_through: null, runbook_deadline: iso(detectedAtMs + DAY_MS),
      exposure_predicates: ['confirmed_wrong_account_redemption'], suppressed_until: null, suppression_reason: null, resolved_at: iso(resolvedAtMs),
      governed_subject_type: 'destination', governed_subject_id: destination.id,
    });
    corpus.incidentFindings.push({
      id: cid('sev0b.finding'), incident_id: incidentId,
      // Real predicate name (lib/engine/coverage.ts / correlate.ts#PREDICATE_ROOT_CAUSE).
      detector_id: 'ad_runs_in_named_account',
      summary: `Observed ad account ${wrongAccountId} is not among the destination's authorized accounts (${destination.ad_account_ids.join(', ')}).`,
      payload: { observedAdAccountId: wrongAccountId, authorizedAdAccountIds: destination.ad_account_ids }, observed_at: iso(detectedAtMs),
    });
    corpus.incidentEvents.push(
      { id: cid('sev0b.event.opened'), incident_id: incidentId, kind: 'opened', actor: 'system:evaluator', at: iso(detectedAtMs), evidence_ref: evidenceId, note: 'Confirmed wrong-account redemption; credential revoked, agency instructed to pause immediately.' },
      { id: cid('sev0b.event.resolved'), incident_id: incidentId, kind: 'resolved', actor: 'operator', at: iso(resolvedAtMs), evidence_ref: null, note: 'Ad paused, access revoked, re-authorization issued into the correct account.' },
    );
    corpus.dealStageByAssetId[assetId] = 'expired';
    note({ id: incidentId, entity: 'incident', label: 'SEV-0 #2 — wrong-account redemption', note: 'Root cause is structurally derived: the observed_ad.ad_account_id literally is not in the destination’s ad_account_ids list. Exercises WRONG_ACCOUNT_REDEMPTION + the confirmed_wrong_account_redemption exposure predicate, resolved.' });
  }

  // =========================================================================================
  // SEV-0 #3 — revoked authorization but buyer reports active delivery (OPEN — populates the
  // live "stop_now" lane in the demo).
  // =========================================================================================
  {
    const brand = brandByName('Cadence Devices');
    const destination = destinationFor(brand.id);
    const creatorId = cid('sev0c.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'dmitri.builds', display_name: 'Dmitri Okonkwo-Hale',
      followers: 120_000, baseline_er: 0.028, locale: 'en-US', timezone: 'America/New_York',
      category: 'tech', is_minor: false, email: 'dmitri.okonkwo-hale@creatormail.example',
      created_at: iso(daysAgo(220)),
    });
    const assetId = cid('sev0c.asset');
    const postedAtMs = daysAgo(60);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@dmitri.builds/video/${digits('sev0c.asset.videoid', 19)}`,
      caption: 'Desk hub teardown — what is actually inside the thing everyone asked about.',
      posted_at: iso(postedAtMs), duration_s: 61, music_source: 'commercial_library', features_minor: false, created_at: iso(postedAtMs + HOUR_MS),
    });
    const licenseTermId = cid('sev0c.licenseterm');
    const windowStartMs = daysAgo(20);
    const windowEndMs = windowStartMs + 60 * DAY_MS; // nominally still active
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = bare(windowEndMs);
    corpus.licenseTerms.push({ id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id, creator_id: creatorId, created_at: iso(windowStartMs) });
    const v1Id = cid('sev0c.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'signature',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true, controlling_timezone: 'America/New_York',
      contract_terminated_at: null, price_usd: 5100, effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    const contentHash = sha256(`${v1Id}|sev0c`);
    corpus.acceptanceRecords.push(
      { id: cid('sev0c.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Dmitri Okonkwo-Hale', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:sev0c.creator').slice(0, 32) },
      { id: cid('sev0c.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + DAY_MS), ip_hash: sha256('ip:sev0c.destination').slice(0, 32) },
    );
    const authorizedAtMs = windowStartMs + 2 * DAY_MS;
    const revokedAtMs = daysAgo(3);
    const authorizationId = cid('sev0c.authorization');
    corpus.authorizationGrants.push({ id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code', credentialPlain: demoCredential(1003), platform_revoked_at: iso(revokedAtMs), created_at: iso(authorizedAtMs) });
    corpus.attestations.push({
      id: cid('sev0c.attestation.revoked'), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.revoked', normalized_value: true, attesting_party: 'creator', attestor_id: creatorId,
      recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation', evidence_ref: null,
      observed_at: iso(revokedAtMs), recorded_at: iso(revokedAtMs), supersedes_id: null, revoked_at: null,
    });

    const importedAtMs = authorizedAtMs + 4 * DAY_MS;
    const manifestId = cid('sev0c.importmanifest');
    const importEvidenceId = cid('sev0c.evidence.import');
    corpus.evidenceArtifacts.push({ id: importEvidenceId, tenant_id: tenantId, sha256: sha256(`sev0c-import:${assetId}`), filename: `tiktok-ads-manager-spark-export_cadence-devices_${bare(importedAtMs)}.csv`, content_type: 'text/csv', byte_size: 2050, uploaded_by: 'buyer-ops', uploaded_at: iso(importedAtMs) });
    corpus.importManifests.push({ id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: importEvidenceId, dialect: 'tiktok_ads_manager_v3', row_count: 1, committed_at: iso(importedAtMs) });
    const creativeVersionId = cid('sev0c.creativeversion');
    corpus.creativeVersions.push({ id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: assetId, observed_label: `Ads Manager creative — dmitri.builds — ${bare(importedAtMs)}`, edits: {}, created_at: iso(importedAtMs) });
    const adId = cid('sev0c.ad1');
    corpus.observedAds.push({
      id: adId, tenant_id: tenantId, manifest_id: manifestId, ad_account_id: destination.ad_account_ids[0],
      campaign_id: digits('sev0c.ad1.campaign', 19), ad_group_id: digits('sev0c.ad1.adgroup', 19), ad_id: digits('sev0c.ad1.adid', 19),
      creative_version_id: creativeVersionId, status: 'active', first_delivered_at: iso(importedAtMs),
      last_delivered_at: iso(demoNowMs - 6 * HOUR_MS), spend_usd: 22_050, impressions: 3_100_000, clicks: 41_000, conversions: 1_260,
    });

    // Buyer's OWN fresh attestation shows delivery continuing — this is what makes the predicate
    // `buyer_reports_active_delivery` true, not an inference.
    const buyerObservedAtMs = demoNowMs - 1 * DAY_MS;
    const deliveryEvidenceId = cid('sev0c.evidence.stillactive');
    corpus.evidenceArtifacts.push({ id: deliveryEvidenceId, tenant_id: tenantId, sha256: sha256(`sev0c-stillactive:${assetId}`), filename: `ads-manager-status-screenshot_cadence-devices_${bare(buyerObservedAtMs)}.png`, content_type: 'image/png', byte_size: 310_200, uploaded_by: 'buyer-ops', uploaded_at: iso(buyerObservedAtMs) });
    corpus.attestations.push({
      id: cid('sev0c.attestation.stilldelivering'), tenant_id: tenantId, subject_type: 'observed_ad', subject_id: adId,
      claim_key: 'flight.is_delivering', normalized_value: true, attesting_party: 'buyer', attestor_id: destination.id,
      recorded_by_actor_id: 'buyer-ops', method: 'screenshot', evidence_ref: deliveryEvidenceId,
      observed_at: iso(buyerObservedAtMs), recorded_at: iso(buyerObservedAtMs), supersedes_id: null, revoked_at: null,
    });

    const detectedAtMs = buyerObservedAtMs;
    const incidentId = cid('sev0c.incident');
    const fp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'AUTHORIZATION_REVOKED',
      governedSubjectType: 'authorization', governedSubjectId: authorizationId, obligationType: 'authorization_grant',
      obligationInstanceId: authorizationId, remediationScopeType: 'authorization', remediationScopeId: authorizationId,
    });
    corpus.incidents.push({
      id: incidentId, tenant_id: tenantId, fingerprint: fp, root_cause_code: 'AUTHORIZATION_REVOKED', severity: 'SEV_0',
      state: 'assigned', owner_id: opsLeadId, title: 'Platform-revoked authorization still delivering — Dmitri Okonkwo-Hale × Cadence Devices',
      opened_at: iso(detectedAtMs), safe_through: iso(revokedAtMs), runbook_deadline: iso(detectedAtMs + DAY_MS),
      exposure_predicates: ['buyer_reports_active_delivery'], suppressed_until: null, suppression_reason: null, resolved_at: null,
      governed_subject_type: 'authorization', governed_subject_id: authorizationId,
    });
    corpus.incidentFindings.push({
      id: cid('sev0c.finding'), incident_id: incidentId,
      // Per w0/tests/contract/hero-scenario.test.ts ("platform revocation vs contractual
      // termination are distinct"), a platform revocation surfaces as the SAME
      // delivery_within_authorization_window edge carrying reasonCode 'platform_revoked' — there
      // is no separate "revocation" predicate.
      detector_id: 'delivery_within_authorization_window',
      summary: `Creator revoked the platform authorization on ${bare(revokedAtMs)}; the buyer's own fresh attestation on ${bare(buyerObservedAtMs)} confirms the ad is still delivering.`,
      payload: { revokedAt: iso(revokedAtMs), buyerObservedAt: iso(buyerObservedAtMs) }, observed_at: iso(detectedAtMs),
    });
    corpus.incidentEvents.push({ id: cid('sev0c.event.opened'), incident_id: incidentId, kind: 'opened', actor: 'system:evaluator', at: iso(detectedAtMs), evidence_ref: deliveryEvidenceId, note: 'Pause-and-delete instruction issued; awaiting confirmation.' });
    corpus.dealStageByAssetId[assetId] = 'delivered';
    corpus.deliveredCount += 1; // still nominally "delivering" (that is the whole problem) at demoNow
    note({ id: incidentId, entity: 'incident', label: 'SEV-0 #3 — revoked but still delivering (OPEN)', note: 'Deliberately left unresolved so the "stop_now" lane has a live example at demoNow. Exercises AUTHORIZATION_REVOKED + buyer_reports_active_delivery, and the SLA rule that buyer flight.is_delivering evidence is fresh for only 2 days.' });
  }

  // =========================================================================================
  // DST boundary fixture — window_end literally 2026-11-01 (the day US DST ends), a 25-hour
  // local day. Reuses Ferro Fitness (same brand/destination as the hero), a second creator.
  // =========================================================================================
  {
    const brand = brandByName('Ferro Fitness');
    const destination = destinationFor(brand.id);
    const creatorId = cid('dst.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'petra.trains', display_name: 'Petra Lindgren',
      followers: 61_000, baseline_er: 0.037, locale: 'en-US', timezone: 'America/Los_Angeles',
      category: 'fitness', is_minor: false, email: 'petra.lindgren@creatormail.example',
      created_at: iso(daysAgo(210)),
    });
    const assetId = cid('dst.asset');
    const postedAtMs = daysAgo(20);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@petra.trains/video/${digits('dst.asset.videoid', 19)}`,
      caption: 'Q4 programming preview — what the next block actually looks like.',
      posted_at: iso(postedAtMs), duration_s: 35, music_source: 'commercial_library', features_minor: false, created_at: iso(postedAtMs + HOUR_MS),
    });
    const licenseTermId = cid('dst.licenseterm');
    const windowStartMs = daysAgo(3);
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = '2026-11-01'; // literal, per the task's explicit DST requirement
    corpus.licenseTerms.push({ id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id, creator_id: creatorId, created_at: iso(windowStartMs) });
    const v1Id = cid('dst.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'fixed_date',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true, controlling_timezone: 'America/Los_Angeles',
      contract_terminated_at: null, price_usd: 3100, effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    // Sanity-bake the DST fact into the compiled control so the UI can display it correctly —
    // resolveWindow() (frozen contract) is what actually proves the 25-hour day; we just store
    // the written form here.
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '1.1',
      text: `Licensed use runs from ${windowStartBare} through ${windowEndBare}, inclusive, America/Los_Angeles time — a US DST rollback day.`,
      constraint: { k: 'time', start: windowStartBare, end: windowEndBare, inclusive: true, tz: 'America/Los_Angeles' },
      createdAt: iso(windowStartMs),
    });
    const contentHash = sha256(`${v1Id}|dst`);
    corpus.acceptanceRecords.push(
      { id: cid('dst.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Petra Lindgren', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:dst.creator').slice(0, 32) },
      { id: cid('dst.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + HOUR_MS * 20), ip_hash: sha256('ip:dst.destination').slice(0, 32) },
    );
    const authorizationId = cid('dst.authorization');
    corpus.authorizationGrants.push({ id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code', credentialPlain: demoCredential(1004), platform_revoked_at: null, created_at: iso(windowStartMs + DAY_MS) });
    corpus.dealStageByAssetId[assetId] = 'authorized';
    note({ id: v1Id, entity: 'license_term_version', label: 'DST boundary fixture — window_end = 2026-11-01', note: 'A bare-date inclusive end that lands exactly on the day US DST ends. The local calendar day is 25 hours long; resolveWindow() (frozen contract) must resolve the boundary using calendar arithmetic in America/Los_Angeles, not a naive +24h. Currently upcoming (no incident) — this fixture exists purely to exercise the resolver on a real row.' });
  }

  // =========================================================================================
  // Midnight-boundary / inclusive-end fixture — an ad that delivers right up to 23:59:59 local
  // on the final licensed day and is (correctly) stopped at the boundary. Reuses Verdant Foods.
  // =========================================================================================
  {
    const brand = brandByName('Verdant Foods');
    const destination = destinationFor(brand.id);
    const creatorId = cid('midnight.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'owen.cooks', display_name: 'Owen Castellane',
      followers: 39_000, baseline_er: 0.045, locale: 'en-US', timezone: 'America/New_York',
      category: 'food', is_minor: false, email: 'owen.castellane@creatormail.example',
      created_at: iso(daysAgo(240)),
    });
    const assetId = cid('midnight.asset');
    const postedAtMs = daysAgo(55);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@owen.cooks/video/${digits('midnight.asset.videoid', 19)}`,
      caption: 'The sauce that saves every weeknight, now with the ratios written down.',
      posted_at: iso(postedAtMs), duration_s: 33, music_source: 'commercial_library', features_minor: false, created_at: iso(postedAtMs + HOUR_MS),
    });
    const licenseTermId = cid('midnight.licenseterm');
    const windowStartMs = daysAgo(40);
    const windowEndMs = daysAgo(10);
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = bare(windowEndMs);
    const controllingTimezone = 'America/New_York';
    corpus.licenseTerms.push({ id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id, creator_id: creatorId, created_at: iso(windowStartMs) });
    const v1Id = cid('midnight.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'signature',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true, controlling_timezone: controllingTimezone,
      contract_terminated_at: null, price_usd: 1900, effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    const resolved = resolveWindow({ start: windowStartBare, end: windowEndBare, endInclusive: true, timezone: controllingTimezone });
    const contentHash = sha256(`${v1Id}|midnight`);
    corpus.acceptanceRecords.push(
      { id: cid('midnight.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Owen Castellane', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:midnight.creator').slice(0, 32) },
      { id: cid('midnight.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + DAY_MS), ip_hash: sha256('ip:midnight.destination').slice(0, 32) },
    );
    const authorizedAtMs = windowStartMs + 2 * DAY_MS;
    const authorizationId = cid('midnight.authorization');
    corpus.authorizationGrants.push({ id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code', credentialPlain: demoCredential(1005), platform_revoked_at: null, created_at: iso(authorizedAtMs) });
    const importedAtMs = authorizedAtMs + 3 * DAY_MS;
    const manifestId = cid('midnight.importmanifest');
    const evidenceId = cid('midnight.evidence.import');
    corpus.evidenceArtifacts.push({ id: evidenceId, tenant_id: tenantId, sha256: sha256(`midnight-import:${assetId}`), filename: `tiktok-ads-manager-spark-export_verdant-foods_${bare(importedAtMs)}.csv`, content_type: 'text/csv', byte_size: 1870, uploaded_by: 'buyer-ops', uploaded_at: iso(importedAtMs) });
    corpus.importManifests.push({ id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: evidenceId, dialect: 'tiktok_ads_manager_v3', row_count: 1, committed_at: iso(importedAtMs) });
    const creativeVersionId = cid('midnight.creativeversion');
    corpus.creativeVersions.push({ id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: assetId, observed_label: `Ads Manager creative — owen.cooks — ${bare(importedAtMs)}`, edits: {}, created_at: iso(importedAtMs) });

    // Delivery runs right up to the LAST MILLISECOND still inside the half-open window — the
    // classic inclusive-end / midnight boundary — then correctly stops.
    const lastCoveredInstantMs = resolved.endExclusiveMs - 1_000; // 23:59:59 local on the final day
    corpus.observedAds.push({
      id: cid('midnight.ad1'), tenant_id: tenantId, manifest_id: manifestId, ad_account_id: destination.ad_account_ids[0],
      campaign_id: digits('midnight.ad1.campaign', 19), ad_group_id: digits('midnight.ad1.adgroup', 19), ad_id: digits('midnight.ad1.adid', 19),
      creative_version_id: creativeVersionId, status: 'ended', first_delivered_at: iso(importedAtMs),
      last_delivered_at: iso(lastCoveredInstantMs), spend_usd: 9_640, impressions: 980_000, clicks: 11_200, conversions: 410,
    });
    corpus.dealStageByAssetId[assetId] = 'expired';
    note({ id: cid('midnight.ad1'), entity: 'observed_ad', label: 'Midnight-boundary / inclusive-end fixture', note: `Delivery is stamped to end at exactly resolveWindow(...).endExclusiveMs - 1s for an inclusive bare-date end (${windowStartBare}..${windowEndBare}, ${controllingTimezone}) — 23:59:59 local on the final licensed day, still covered, with the very next second correctly outside the window. No incident: this is the healthy, correctly-handled case, kept as a concrete on-screen example of the boundary logic in lib/contract/time.ts.` });

    // Deliberate RENEWAL-GAP fixture, layered onto this same relationship: a real 12-day gap
    // between v1 ending and v2 being signed, with a SEV-2 deadline incident opened at the
    // boundary and resolved once the renewal lands. Reuses the same license_term (a real
    // "renewals/amendments on a previously successful relationship").
    const gapStartMs = windowEndMs; // v1's coverage end, same instant used above
    const renewalSignedMs = gapStartMs + 12 * DAY_MS; // a genuine 12-day gap with no coverage
    const v2StartBare = bare(renewalSignedMs);
    const v2EndBare = bare(renewalSignedMs + 45 * DAY_MS);
    const v2Id = cid('midnight.ltv2');
    corpus.licenseTermVersions.push({
      id: v2Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 2, start_trigger: 'signature',
      window_start: v2StartBare, window_end: v2EndBare, end_inclusive: true, controlling_timezone: controllingTimezone,
      contract_terminated_at: null, price_usd: 2100, effective_from: iso(renewalSignedMs), supersedes_id: v1Id,
      created_at: iso(renewalSignedMs),
    });
    const gapIncidentId = cid('midnight.incident.renewalgap');
    // obligationInstanceId is the LICENSE TERM id (not the version id) — matches
    // lib/engine/correlate.ts#scopeFor()'s RENEWAL_GAP case exactly.
    const gapFp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'RENEWAL_GAP',
      governedSubjectType: 'licensed_asset', governedSubjectId: assetId, obligationType: 'license_term',
      obligationInstanceId: licenseTermId, remediationScopeType: 'license_term', remediationScopeId: licenseTermId,
    });
    corpus.incidents.push({
      id: gapIncidentId, tenant_id: tenantId, fingerprint: gapFp, root_cause_code: 'RENEWAL_GAP', severity: 'SEV_2',
      state: 'resolved', owner_id: opsLeadId, title: 'Renewal gap — Owen Castellane × Verdant Foods',
      opened_at: iso(gapStartMs - DAY_MS), safe_through: iso(gapStartMs), runbook_deadline: iso(gapStartMs + DAY_MS),
      exposure_predicates: [], suppressed_until: null, suppression_reason: null, resolved_at: iso(renewalSignedMs),
      governed_subject_type: 'licensed_asset', governed_subject_id: assetId,
    });
    corpus.incidentFindings.push({
      id: cid('midnight.finding.renewalgap'), incident_id: gapIncidentId, detector_id: 'renewal_gap_check',
      summary: `Coverage ended ${windowEndBare} with no renewal on file; ad was correctly paused at the boundary. Renewed ${v2StartBare} after a ${Math.round((renewalSignedMs - gapStartMs) / DAY_MS)}-day gap.`,
      payload: { gapDays: Math.round((renewalSignedMs - gapStartMs) / DAY_MS) }, observed_at: iso(gapStartMs - DAY_MS),
    });
    corpus.incidentEvents.push(
      { id: cid('midnight.event.gap.opened'), incident_id: gapIncidentId, kind: 'opened', actor: 'system:evaluator', at: iso(gapStartMs - DAY_MS), evidence_ref: null, note: 'Coverage boundary approaching with no renewal on file.' },
      { id: cid('midnight.event.gap.resolved'), incident_id: gapIncidentId, kind: 'resolved', actor: 'operator', at: iso(renewalSignedMs), evidence_ref: null, note: 'Renewal signed after a real gap; delivery had already been correctly paused for the gap window.' },
    );
    note({ id: v2Id, entity: 'license_term_version', label: 'Renewal-gap fixture — v2 starts 12 days after v1 ended', note: 'A deliberate, real gap (not an off-by-one): v2.window_start is 12 days after v1\'s resolved window_end, with delivery correctly paused throughout. Exercises RENEWAL_GAP as a SEV-2 deadline incident, resolved once the renewal is signed.' });
  }

  // =========================================================================================
  // HEALTHY REFERENCE — a deliberately CLEAN, currently-delivering deal, built specifically so
  // an invariant test can call the real evaluateCoverage() and assert `verdict === 'covered'`
  // without depending on which background deal happened to avoid every edge that the engine
  // marks unproven BY DESIGN (an account_level authorization, a spend cap the flight might
  // exceed, or a 'claims'/'exclusivity' control the engine has no evaluation branch for — see
  // lib/engine/coverage.ts's own "EXHAUSTIVE" section). This one has none of those: spark_code
  // authorization, no spend cap, only 'time' and 'advertiser' controls, four fresh mutually
  // agreeing attestations, and delivery strictly inside both the licence and authorization
  // windows. If this ever stops evaluating to `covered`, the corpus's healthy-majority property
  // is broken for real, not just for this one fixture.
  // =========================================================================================
  {
    const brand = brandByName('Cadence Devices');
    const destination = destinationFor(brand.id);
    const creatorId = cid('healthy.creator');
    corpus.creators.push({
      id: creatorId, tenant_id: tenantId, handle: 'nadia.builds', display_name: 'Nadia Okafor',
      followers: 74_000, baseline_er: 0.033, locale: 'en-US', timezone: 'America/New_York',
      category: 'tech', is_minor: false, email: 'nadia.okafor@creatormail.example',
      created_at: iso(daysAgo(230)),
    });
    const assetId = cid('healthy.asset');
    const postedAtMs = daysAgo(50);
    corpus.licensedAssets.push({
      id: assetId, tenant_id: tenantId, creator_id: creatorId, platform: 'tiktok',
      platform_url: `https://www.tiktok.com/@nadia.builds/video/${digits('healthy.asset.videoid', 19)}`,
      caption: 'Desk hub cable routing, start to finish — the setup everyone keeps asking about.',
      posted_at: iso(postedAtMs), duration_s: 47, music_source: 'commercial_library', features_minor: false,
      created_at: iso(postedAtMs + HOUR_MS),
    });

    const licenseTermId = cid('healthy.licenseterm');
    const windowStartMs = daysAgo(15);
    const windowStartBare = bare(windowStartMs);
    const windowEndBare = bare(windowStartMs + 30 * DAY_MS); // ends 15 days from now — comfortably still open
    const controllingTimezone = 'America/New_York';
    corpus.licenseTerms.push({ id: licenseTermId, tenant_id: tenantId, licensed_asset_id: assetId, destination_id: destination.id, creator_id: creatorId, created_at: iso(windowStartMs) });
    const v1Id = cid('healthy.ltv1');
    corpus.licenseTermVersions.push({
      id: v1Id, tenant_id: tenantId, license_term_id: licenseTermId, version_no: 1, start_trigger: 'signature',
      window_start: windowStartBare, window_end: windowEndBare, end_inclusive: true, controlling_timezone: controllingTimezone,
      contract_terminated_at: null, price_usd: 3400, effective_from: iso(windowStartMs), supersedes_id: null, created_at: iso(windowStartMs),
    });
    // ONLY 'time' and 'advertiser' controls — no spend cap, no claims, no exclusivity. Those are
    // exactly the constraint kinds lib/engine/coverage.ts knows how to evaluate; anything else
    // reads as unproven by design, which would sink this fixture's whole purpose.
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '1.1',
      text: `Licensed use runs from ${windowStartBare} through ${windowEndBare}, inclusive, ${controllingTimezone} time.`,
      constraint: { k: 'time', start: windowStartBare, end: windowEndBare, inclusive: true, tz: controllingTimezone },
      createdAt: iso(windowStartMs),
    });
    addClauseAndControl({
      licenseTermId, licenseTermVersionId: v1Id, clauseNumber: '2.1',
      text: `Use is authorized only in the named destination account(s) of ${destination.legal_entity}.`,
      constraint: { k: 'advertiser', legalEntity: destination.legal_entity, businessCenterId: destination.business_center_id, adAccountIds: destination.ad_account_ids },
      createdAt: iso(windowStartMs),
    });

    const contentHash = sha256(`${v1Id}|healthy`);
    corpus.acceptanceRecords.push(
      { id: cid('healthy.acceptance.creator'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'creator', typed_name: 'Nadia Okafor', content_hash: contentHash, accepted_at: iso(windowStartMs), ip_hash: sha256('ip:healthy.creator').slice(0, 32) },
      { id: cid('healthy.acceptance.buyer'), tenant_id: tenantId, license_term_version_id: v1Id, party: 'buyer', typed_name: `${destination.legal_entity} media desk`, content_hash: contentHash, accepted_at: iso(windowStartMs + DAY_MS), ip_hash: sha256('ip:healthy.destination').slice(0, 32) },
    );

    const authorizedAtMs = windowStartMs + 2 * DAY_MS;
    const authorizationId = cid('healthy.authorization');
    corpus.authorizationGrants.push({
      id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method: 'spark_code',
      credentialPlain: demoCredential(1006), platform_revoked_at: null, created_at: iso(authorizedAtMs),
    });

    // FOUR fresh, mutually agreeing attestations — both claim keys, both parties. This is the
    // exact gap the security review found: creator-only, window_end-only attestations can NEVER
    // make this edge `satisfied`, no matter how healthy the underlying deal is.
    const resolved = resolveWindow({ start: windowStartBare, end: windowEndBare, endInclusive: true, timezone: controllingTimezone });
    const authWindowStartIso = iso(resolved.startMs);
    const authWindowEndIso = iso(resolved.endExclusiveMs - 1);
    const attestedAtMs = daysAgo(2); // recent — comfortably inside the 30-day default SLA
    const mkAttestation = (party: 'creator' | 'buyer', claimKey: 'authorization.window_start' | 'authorization.window_end', value: string, label: string) => ({
      id: cid(`healthy.attestation.${label}`), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: claimKey, normalized_value: value, attesting_party: party,
      attestor_id: party === 'creator' ? creatorId : destination.id,
      recorded_by_actor_id: party === 'creator' ? 'system:onboarding' : 'buyer-ops',
      method: party === 'creator' ? ('typed_attestation' as const) : ('screenshot' as const),
      evidence_ref: null, observed_at: iso(attestedAtMs), recorded_at: iso(attestedAtMs),
      supersedes_id: null, revoked_at: null,
    });
    corpus.attestations.push(
      mkAttestation('creator', 'authorization.window_start', authWindowStartIso, 'creator.start'),
      mkAttestation('creator', 'authorization.window_end', authWindowEndIso, 'creator.end'),
      mkAttestation('buyer', 'authorization.window_start', authWindowStartIso, 'buyer.start'),
      mkAttestation('buyer', 'authorization.window_end', authWindowEndIso, 'buyer.end'),
    );

    const importedAtMs = authorizedAtMs + 3 * DAY_MS;
    const evidenceId = cid('healthy.evidence.import');
    corpus.evidenceArtifacts.push({
      id: evidenceId, tenant_id: tenantId, sha256: sha256(`healthy-import:${assetId}`),
      filename: `tiktok-ads-manager-spark-export_cadence-devices-healthy-ref_${bare(importedAtMs)}.csv`,
      content_type: 'text/csv', byte_size: 2010, uploaded_by: 'buyer-ops', uploaded_at: iso(importedAtMs),
    });
    const manifestId = cid('healthy.importmanifest');
    corpus.importManifests.push({ id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: evidenceId, dialect: 'tiktok_ads_manager_v3', row_count: 1, committed_at: iso(importedAtMs) });
    const creativeVersionId = cid('healthy.creativeversion');
    corpus.creativeVersions.push({ id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: assetId, observed_label: `Ads Manager creative — nadia.builds — ${bare(importedAtMs)}`, edits: {}, created_at: iso(importedAtMs) });

    const firstDeliveredAtMs = daysAgo(10);
    const lastDeliveredAtMs = daysAgo(0.1); // both strictly inside the licence/authorization window
    corpus.observedAds.push({
      id: cid('healthy.ad1'), tenant_id: tenantId, manifest_id: manifestId, ad_account_id: destination.ad_account_ids[0],
      campaign_id: digits('healthy.ad1.campaign', 19), ad_group_id: digits('healthy.ad1.adgroup', 19), ad_id: digits('healthy.ad1.adid', 19),
      creative_version_id: creativeVersionId, status: 'active', first_delivered_at: iso(firstDeliveredAtMs),
      last_delivered_at: iso(lastDeliveredAtMs), spend_usd: 5_240.5, impressions: 610_000, clicks: 7_320, conversions: 268,
    });

    corpus.dealStageByAssetId[assetId] = 'delivered';
    corpus.deliveredCount += 1;
    note({
      id: assetId, entity: 'licensed_asset', label: 'Healthy reference deal — Nadia Okafor × Cadence Devices',
      note: 'Deliberately clean, currently-delivering deal with four fresh mutually-agreeing attestations (both claim keys, both parties) and no unproven-by-design controls (no account_level grant, no spend cap, no claims/exclusivity clause). Exists so an invariant test can call the real evaluateCoverage() and assert verdict === "covered" without depending on which background deal happened to dodge every edge the engine marks unproven by construction.',
    });
  }

  // Every licensed_asset gets organic metrics history, curated ones included — otherwise the
  // hero post would be the one asset in the whole corpus with no engagement time series.
  {
    const creatorById = new Map(corpus.creators.map((c) => [c.id, c]));
    for (const asset of corpus.licensedAssets) {
      const creator = creatorById.get(asset.creator_id);
      if (!creator) continue;
      const rng = forkRng(0, `curated:metrics:${asset.id}`);
      const sim = simulateMetrics({
        rng, licensedAssetId: asset.id, followers: creator.followers, baselineEr: creator.baseline_er,
        postedAtMs: Date.parse(asset.posted_at), demoNowMs,
      });
      const snapIdRng = forkRng(0, `curated:metrics:${asset.id}:ids`);
      for (const snap of sim.snapshots) {
        corpus.metricSnapshots.push({ ...snap, id: uuidFrom(snapIdRng) });
      }
    }
  }

  return corpus;
}
