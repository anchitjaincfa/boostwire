/**
 * THE COVERAGE ENGINE.
 *
 * A pure function. No I/O, no `Date.now()`, no database. Given everything known about one observed
 * ad and an instant to evaluate at, it derives the chain that must hold for the use to be lawful,
 * and marks the precise edge that fails.
 *
 * Two rules keep this honest:
 *
 *  1. The authorization window is NEVER derived from the licence window. It is only ever known
 *     through attestation, because the platform is the source of truth and Boostwire cannot read
 *     it. A creator can revoke unilaterally at any moment.
 *
 *  2. A disagreement between the creator and the buyer is `unproven`, not `broken`. Boostwire has
 *     no authoritative source to say which of them is right. It still blocks the launch.
 */
import {
  type CoverageEdge,
  type CoverageGraph,
  type CoverageNode,
  type ReasonCode,
  aggregateVerdict,
  edgeId,
  stateFromEvidence,
  compact,
} from '@/lib/contract/coverage';
import {
  type Attestation,
  type ClaimKey,
  type EvidenceAssessment,
  assess,
  isProven,
} from '@/lib/contract/attestation';
import { type CompiledControl, hasSpendCap } from '@/lib/contract/constraints';
import { resolveWindow, windowsOverlap, type ResolvedWindow } from '@/lib/contract/time';
import type { DemoInstant } from '@/lib/contract/clock';
import { adIdentityKey, type AdIdentity } from '@/lib/contract/ids';

export interface EvaluationInput {
  tenantId: string;

  licensedAssetId: string;
  licensedAssetLabel: string;

  /** The immutable version effective at `asOf` — NOT simply the latest row. */
  licenseTermVersion: {
    id: string;
    licenseTermId: string;
    startTrigger: 'signature' | 'fixed_date' | 'import_verified' | 'first_impression';
    windowStart: string;
    windowEnd: string;
    endInclusive: boolean;
    controllingTimezone: string;
    contractTerminatedAt: string | null;
    acceptedByCreator: boolean;
    acceptedByBuyer: boolean;
    /**
     * sha256 of the exact terms each party accepted. Counting two acceptance ROWS is not enough:
     * if the creator signed one snapshot and the buyer signed another (mid-amendment, say), there
     * is no meeting of minds and nothing was actually agreed. Null when that party has not accepted.
     */
    acceptanceHashCreator: string | null;
    acceptanceHashBuyer: string | null;
  };

  compiledControls: readonly CompiledControl[];

  authorization: {
    id: string;
    method: 'spark_code' | 'video_request' | 'account_level' | 'off_platform' | 'direct_sync';
    platformRevokedAt: string | null;
  };

  destination: {
    id: string;
    legalEntity: string;
    businessCenterId: string;
    adAccountIds: readonly string[];
  };

  observedAd: AdIdentity & {
    id: string;
    status: 'active' | 'paused' | 'ended' | 'deleted' | 'rejected' | 'unknown';
    firstDeliveredAt: string | null;
    lastDeliveredAt: string | null;
    spendUsd: number;
    /** NULL means the observed creative could not be traced back to a licensed asset. */
    creativeVersionId: string | null;
    creativeDerivesFromAssetId: string | null;
    creativeEdits: { cutdown?: boolean; overlay?: boolean; dub?: boolean; captionChange?: boolean };
    geo: readonly string[];
  };

  attestations: readonly Attestation[];

  /** Proof that every consuming ad was deleted — required once the boundary has passed. */
  windDown: { dueAt: string | null; proofArtifactId: string | null } | null;
}

const N = {
  clause: 'clause',
  term: 'license_term_version',
  control: (id: string) => `compiled_control:${id}`,
  auth: 'authorization',
  dest: 'destination',
  asset: 'licensed_asset',
  creative: 'observed_creative_version',
  delivery: 'observed_delivery_interval',
} as const;

export function evaluateCoverage(input: EvaluationInput, asOf: DemoInstant): CoverageGraph {
  const atMs = Date.parse(asOf);
  const nodes: CoverageNode[] = [];
  const edges: (CoverageEdge | null)[] = [];

  const licenceWindow = resolveWindow({
    start: input.licenseTermVersion.windowStart,
    end: input.licenseTermVersion.windowEnd,
    endInclusive: input.licenseTermVersion.endInclusive,
    timezone: input.licenseTermVersion.controllingTimezone,
  });

  const deliveryWindow = observedDeliveryWindow(input, atMs);

  // ---- nodes -------------------------------------------------------------
  nodes.push(
    { id: N.term, kind: 'license_term_version', label: 'Licence term', detail: {
      window: `${input.licenseTermVersion.windowStart} → ${input.licenseTermVersion.windowEnd}`,
      endInclusive: input.licenseTermVersion.endInclusive,
      timezone: input.licenseTermVersion.controllingTimezone,
      startTrigger: input.licenseTermVersion.startTrigger,
    } },
    { id: N.auth, kind: 'authorization', label: `Authorization (${input.authorization.method})`, detail: {
      method: input.authorization.method,
      platformRevokedAt: input.authorization.platformRevokedAt,
    } },
    { id: N.dest, kind: 'destination', label: input.destination.legalEntity, detail: {
      businessCenterId: input.destination.businessCenterId,
      adAccountIds: [...input.destination.adAccountIds],
    } },
    { id: N.asset, kind: 'licensed_asset', label: input.licensedAssetLabel, detail: { id: input.licensedAssetId } },
    { id: N.creative, kind: 'observed_creative_version', label: 'Observed creative', detail: {
      creativeVersionId: input.observedAd.creativeVersionId,
      edits: input.observedAd.creativeEdits,
    } },
    { id: N.delivery, kind: 'observed_delivery_interval', label: 'Observed delivery', detail: {
      status: input.observedAd.status,
      firstDeliveredAt: input.observedAd.firstDeliveredAt,
      lastDeliveredAt: input.observedAd.lastDeliveredAt,
    } },
  );
  for (const c of input.compiledControls) {
    nodes.push({
      id: N.control(c.obligationInstanceId),
      kind: 'compiled_control',
      label: `${c.constraint.k} control`,
      detail: { clause: c.sourceClauseNumber, constraint: c.constraint },
    });
  }

  // ---- 1. the agreement actually exists, on the SAME terms ----------------
  {
    const ltv = input.licenseTermVersion;
    const both = ltv.acceptedByCreator && ltv.acceptedByBuyer;
    // Both hashes present and equal = the two parties accepted the same snapshot.
    const sameTerms =
      ltv.acceptanceHashCreator !== null &&
      ltv.acceptanceHashBuyer !== null &&
      ltv.acceptanceHashCreator === ltv.acceptanceHashBuyer;
    const mismatch = both && !sameTerms;

    const reasons: ReasonCode[] = [];
    if (!both) reasons.push('one_sided_only');
    if (mismatch) reasons.push('acceptance_terms_mismatch');

    edges.push({
      id: edgeId(N.clause, N.term, 'term_accepted_by_both_parties'),
      from: N.clause, to: N.term, predicate: 'term_accepted_by_both_parties',
      state: both && sameTerms ? 'satisfied' : 'broken',
      reasonCodes: reasons,
      evidenceRefs: [], claimKeys: [], sourceClauseId: null,
      explain: mismatch
        ? 'Both parties signed, but they signed DIFFERENT snapshots of the terms — the content hashes do not match. Two signatures on two different documents are not an agreement.'
        : both
          ? 'Both the creator and the advertiser accepted the same terms, and the content hashes match.'
          : 'A term version accepted by only one party licenses nothing.',
    });
  }

  // ---- 2. contract not terminated ----------------------------------------
  {
    const terminated =
      input.licenseTermVersion.contractTerminatedAt !== null &&
      Date.parse(input.licenseTermVersion.contractTerminatedAt) <= atMs;
    edges.push({
      id: edgeId(N.term, N.delivery, 'contract_not_terminated'),
      from: N.term, to: N.delivery, predicate: 'contract_not_terminated',
      state: terminated ? 'broken' : 'satisfied',
      reasonCodes: terminated ? ['contract_terminated'] : [],
      evidenceRefs: [], claimKeys: [], sourceClauseId: null,
      explain: terminated
        ? 'The contract was terminated. Note that terminating the contract does NOT disable the platform authorization — the code may still work.'
        : 'No termination recorded.',
    });
  }

  // ---- 3. delivery inside the LICENCE window ------------------------------
  {
    const inside = deliveryWindow === null ? null : windowsOverlapStrictlyInside(deliveryWindow, licenceWindow);
    const timeControl = input.compiledControls.find((c) => c.constraint.k === 'time');
    edges.push({
      id: edgeId(N.term, N.delivery, 'delivery_within_licence_window'),
      from: N.term, to: N.delivery, predicate: 'delivery_within_licence_window',
      state: inside === null ? 'unproven' : inside ? 'satisfied' : 'broken',
      reasonCodes: inside === null ? ['no_evidence'] : inside ? [] : ['outside_window'],
      evidenceRefs: [],
      claimKeys: ['flight.first_delivered_at', 'flight.last_delivered_at'],
      sourceClauseId: timeControl?.sourceClauseVersionId ?? null,
      explain:
        inside === false
          ? 'Delivery was observed outside the licensed window. Advertising outside the licence is unlicensed use.'
          : inside === null
            ? 'No observed delivery interval has been reported, so coverage cannot be established.'
            : 'Observed delivery falls inside the licensed window.',
    });
  }

  // ---- 4. AUTHORIZATION window — attested only, never derived -------------
  {
    const endA = assess('authorization.window_end', input.attestations, asOf);
    const startA = assess('authorization.window_start', input.attestations, asOf);
    const proven = isProven(endA) && isProven(startA);
    const anyStale =
      endA.creator?.freshness === 'stale' || endA.buyer?.freshness === 'stale' ||
      startA.creator?.freshness === 'stale' || startA.buyer?.freshness === 'stale';
    const anyPresent = Boolean(endA.creator || endA.buyer);
    const agreement = endA.agreement === 'conflict' || startA.agreement === 'conflict'
      ? 'conflict' as const
      : endA.agreement;

    const revoked =
      input.authorization.platformRevokedAt !== null &&
      Date.parse(input.authorization.platformRevokedAt) <= atMs;

    // Agreeing on the window is NOT the same as delivering inside it. Once the window is
    // corroborated we must actually compare the observed delivery interval against it — otherwise
    // an ad that ran a week after the authorization lapsed still reads as `satisfied` purely
    // because both parties agree on when the authorization ended.
    const attestedWindow = provenAuthorizationWindow(startA, endA, proven);
    const deliveredOutside =
      attestedWindow !== null &&
      deliveryWindow !== null &&
      !windowsOverlapStrictlyInside(deliveryWindow, attestedWindow);

    const base = stateFromEvidence({
      proven, agreement, anyStale, anyPresent,
      // Two things positively DISPROVE current authorization: the platform grant was revoked, or
      // corroborated dates show delivery happened outside the granted window.
      disprovenByFreshEvidence: revoked || deliveredOutside,
    });

    edges.push({
      id: edgeId(N.auth, N.delivery, 'delivery_within_authorization_window'),
      from: N.auth, to: N.delivery, predicate: 'delivery_within_authorization_window',
      state: base.state,
      reasonCodes: revoked
        ? ['platform_revoked']
        : deliveredOutside
          ? ['outside_window']
          : base.reasonCodes,
      evidenceRefs: evidenceRefsOf([endA, startA]),
      claimKeys: ['authorization.window_start', 'authorization.window_end'],
      sourceClauseId: null,
      explain: revoked
        ? 'The platform authorization was revoked. Revoking the authorization does not terminate the contract — those are separate facts.'
        : deliveredOutside
          ? 'Both parties agree on the authorization window, and the observed delivery falls OUTSIDE it. Agreement about the dates is not the same as delivering inside them.'
        : agreement === 'conflict'
          ? 'The creator and the advertiser report different authorization windows. Boostwire cannot read the platform, so this is UNPROVEN rather than proof of a violation — but it blocks launch until reconciled.'
          : proven
            ? 'Both parties independently report the same authorization window, and both reports are current.'
            : 'The authorization window is not corroborated by two current, agreeing reports.',
    });
  }

  // ---- 5. the ad is in a NAMED account -----------------------------------
  {
    const advControl = input.compiledControls.find(
      (c): c is CompiledControl & { constraint: Extract<CompiledControl['constraint'], { k: 'advertiser' }> } =>
        c.constraint.k === 'advertiser',
    );
    // The ACCEPTED control is the authority, not `advertiser_destination.ad_account_ids`. That row
    // is mutable: anyone could add an account to it afterwards and an ad in the new account would
    // silently pass, even though the creator never agreed to it. Fall back to the destination row
    // only when no advertiser control was compiled.
    const permittedAccounts = advControl
      ? advControl.constraint.adAccountIds
      : input.destination.adAccountIds;
    const named = permittedAccounts.includes(input.observedAd.adAccountId);
    edges.push({
      id: edgeId(N.dest, N.delivery, 'ad_runs_in_named_account'),
      from: N.dest, to: N.delivery, predicate: 'ad_runs_in_named_account',
      state: named ? 'satisfied' : 'broken',
      reasonCodes: named ? [] : ['destination_mismatch'],
      evidenceRefs: [], claimKeys: ['authorization.destination_ad_account'],
      sourceClauseId: advControl?.sourceClauseVersionId ?? null,
      explain: named
        ? `Ad account ${input.observedAd.adAccountId} is named on the accepted licence terms.`
        : `Ad account ${input.observedAd.adAccountId} is NOT named on the ACCEPTED terms (${permittedAccounts.join(', ') || 'none'}). The authorization was redeemed in an account the creator never agreed to.`,
    });
  }

  // ---- 6. CREATIVE LINEAGE — the edge that stops a false proof ------------
  // Without this, a valid authorization for post A would "cover" an ad running post B.
  {
    const traced = input.observedAd.creativeDerivesFromAssetId;
    const matches = traced !== null && traced === input.licensedAssetId;
    edges.push({
      id: edgeId(N.creative, N.asset, 'creative_derives_from_licensed_asset'),
      from: N.creative, to: N.asset, predicate: 'creative_derives_from_licensed_asset',
      state: traced === null ? 'unproven' : matches ? 'satisfied' : 'broken',
      reasonCodes: traced === null ? ['no_evidence'] : matches ? [] : ['asset_lineage_mismatch'],
      evidenceRefs: [], claimKeys: ['creative.version_matches_licensed_asset'],
      sourceClauseId: null,
      explain:
        traced === null
          ? 'The observed creative has not been traced back to a licensed asset, so no authorization can be said to cover it.'
          : matches
            ? 'The running creative derives from the licensed asset.'
            : 'The running creative derives from a DIFFERENT asset than the one licensed. A valid authorization for one post does not cover another.',
    });
  }

  // ---- 7. edits within scope (omitted when no edit control exists) --------
  {
    const editControl = input.compiledControls.find(
      (c): c is CompiledControl & { constraint: Extract<CompiledControl['constraint'], { k: 'edit' }> } =>
        c.constraint.k === 'edit',
    );
    if (editControl) {
      const e = input.observedAd.creativeEdits;
      const c = editControl.constraint;
      const violations = [
        e.cutdown && !c.cutdowns ? 'cutdown' : null,
        e.overlay && !c.overlays ? 'overlay' : null,
        e.dub && !c.dubs ? 'dub' : null,
        e.captionChange && !c.captionChange ? 'caption change' : null,
      ].filter(Boolean) as string[];
      edges.push({
        id: edgeId(N.control(editControl.obligationInstanceId), N.creative, 'edits_within_scope'),
        from: N.control(editControl.obligationInstanceId), to: N.creative, predicate: 'edits_within_scope',
        state: violations.length === 0 ? 'satisfied' : 'broken',
        reasonCodes: violations.length === 0 ? [] : ['edit_not_permitted'],
        evidenceRefs: [], claimKeys: ['creative.edits_applied'],
        sourceClauseId: editControl.sourceClauseVersionId,
        explain: violations.length === 0
          ? 'The observed creative is within the permitted edit scope.'
          : `Not permitted by clause ${editControl.sourceClauseNumber}: ${violations.join(', ')}.`,
      });
    }
  }

  // ---- 8. spend cap (null means NO CAP — never zero) ----------------------
  {
    const spendControl = input.compiledControls.find(
      (c): c is CompiledControl & { constraint: Extract<CompiledControl['constraint'], { k: 'spend' }> } =>
        c.constraint.k === 'spend',
    );
    if (spendControl && hasSpendCap(spendControl.constraint)) {
      const over = input.observedAd.spendUsd > spendControl.constraint.capUsd;
      edges.push({
        id: edgeId(N.control(spendControl.obligationInstanceId), N.delivery, 'spend_within_cap'),
        from: N.control(spendControl.obligationInstanceId), to: N.delivery, predicate: 'spend_within_cap',
        state: over ? 'broken' : 'satisfied',
        reasonCodes: over ? ['spend_over_cap'] : [],
        evidenceRefs: [], claimKeys: ['flight.spend_usd'],
        sourceClauseId: spendControl.sourceClauseVersionId,
        explain: over
          ? `Observed spend $${input.observedAd.spendUsd} exceeds the creator-agreed cap of $${spendControl.constraint.capUsd} (clause ${spendControl.sourceClauseNumber}).`
          : `Observed spend is within the agreed cap.`,
      });
    }
  }

  // ---- 9. geography -------------------------------------------------------
  {
    const geoControl = input.compiledControls.find(
      (c): c is CompiledControl & { constraint: Extract<CompiledControl['constraint'], { k: 'geo' }> } =>
        c.constraint.k === 'geo',
    );
    if (geoControl && input.observedAd.geo.length > 0) {
      const allow = geoControl.constraint.allow;
      const deny = geoControl.constraint.deny;
      const bad = input.observedAd.geo.filter(
        (g) => deny.includes(g) || (allow.length > 0 && !allow.includes(g)),
      );
      edges.push({
        id: edgeId(N.control(geoControl.obligationInstanceId), N.delivery, 'geo_within_scope'),
        from: N.control(geoControl.obligationInstanceId), to: N.delivery, predicate: 'geo_within_scope',
        state: bad.length === 0 ? 'satisfied' : 'broken',
        reasonCodes: bad.length === 0 ? [] : ['geo_out_of_scope'],
        evidenceRefs: [], claimKeys: [], sourceClauseId: geoControl.sourceClauseVersionId,
        explain: bad.length === 0
          ? 'Delivery geography is within the licensed territory.'
          : `Delivered in territories outside the licence: ${bad.join(', ')} (clause ${geoControl.sourceClauseNumber}).`,
      });
    }
  }

  // ---- 10. an account-level grant is broader than the commercial licence --
  {
    if (input.authorization.method === 'account_level') {
      edges.push({
        id: edgeId(N.auth, N.term, 'grant_not_broader_than_licence'),
        from: N.auth, to: N.term, predicate: 'grant_not_broader_than_licence',
        state: 'unproven',
        reasonCodes: ['grant_broader_than_license'],
        evidenceRefs: [], claimKeys: ['authorization.method'], sourceClauseId: null,
        explain:
          'This is an account-level authorization: the platform grant covers more of the creator\'s account than the commercial licence does. That gap is a rights-leak risk and needs an explicit scope note.',
      });
    }
  }

  // ---- 11. proof of stop, once the boundary has passed --------------------
  {
    const pastBoundary = atMs >= licenceWindow.endExclusiveMs;
    const stillLive = input.observedAd.status === 'active' || input.observedAd.status === 'paused';
    if (pastBoundary && stillLive) {
      const proven = input.windDown?.proofArtifactId != null;
      edges.push({
        id: edgeId(N.delivery, N.term, 'consuming_ads_provably_stopped'),
        from: N.delivery, to: N.term, predicate: 'consuming_ads_provably_stopped',
        state: proven ? 'satisfied' : 'broken',
        reasonCodes: proven ? [] : ['stop_proof_missing'],
        evidenceRefs: input.windDown?.proofArtifactId ? [input.windDown.proofArtifactId] : [],
        claimKeys: ['winddown.all_consuming_ads_deleted'], sourceClauseId: null,
        explain: proven
          ? 'Deletion evidence has been supplied for every consuming ad.'
          : input.observedAd.status === 'paused'
            ? 'The licence has ended and this ad is PAUSED, not deleted. A paused ad can be restarted, and the platform will not let the authorization be deleted while any consuming ad still exists.'
            : 'The licence has ended and this ad is still active with no proof of stop.',
      });
    }
  }

  // ---- 12. EXHAUSTIVE: every accepted control must be evaluated ------------
  // Codex: "Terms contain placement, landing-page/CTA, claims, or exclusivity controls, the engine
  // has no corresponding evaluation branch, and with the remaining edges satisfied the verdict
  // becomes `covered`." An accepted obligation that nothing checks must never read as proof.
  {
    const evaluated = new Set(['time', 'advertiser', 'edit', 'spend', 'geo']);
    for (const c of input.compiledControls) {
      if (evaluated.has(c.constraint.k)) continue;
      edges.push({
        id: edgeId(N.control(c.obligationInstanceId), N.delivery, `control_evaluated:${c.constraint.k}`),
        from: N.control(c.obligationInstanceId), to: N.delivery,
        predicate: `control_evaluated:${c.constraint.k}`,
        state: 'unproven',
        reasonCodes: ['no_evidence'],
        evidenceRefs: [], claimKeys: [],
        sourceClauseId: c.sourceClauseVersionId,
        explain: `Clause ${c.sourceClauseNumber} imposes a ${c.constraint.k} obligation that Boostwire has no evidence source for, so compliance with it cannot be established. Unevaluated is UNPROVEN, never covered.`,
      });
    }
    // A geo control with no observed geography is likewise unproven, not omitted.
    const geoControl = input.compiledControls.find((c) => c.constraint.k === 'geo');
    if (geoControl && input.observedAd.geo.length === 0) {
      edges.push({
        id: edgeId(N.control(geoControl.obligationInstanceId), N.delivery, 'geo_within_scope'),
        from: N.control(geoControl.obligationInstanceId), to: N.delivery, predicate: 'geo_within_scope',
        state: 'unproven',
        reasonCodes: ['no_evidence'],
        evidenceRefs: [], claimKeys: [],
        sourceClauseId: geoControl.sourceClauseVersionId,
        explain: `Clause ${geoControl.sourceClauseNumber} limits the licensed territory, and no delivery geography has been reported. Absence of data is not compliance.`,
      });
    }
  }

  const finalEdges = compact(edges);
  return {
    nodes,
    edges: finalEdges,
    verdict: aggregateVerdict(finalEdges),
    asOf,
    subjectAdKey: adIdentityKey(input.observedAd),
  };
}

/**
 * The authorization window as ATTESTED, but only when both parties are current and agree.
 * Returns null whenever we do not have proof, so an unproven window can never be used to
 * conclude that delivery was out of bounds.
 */
function provenAuthorizationWindow(
  startA: EvidenceAssessment,
  endA: EvidenceAssessment,
  proven: boolean,
): ResolvedWindow | null {
  if (!proven) return null;
  const startRaw = startA.creator?.attestation.normalizedValue ?? startA.buyer?.attestation.normalizedValue;
  const endRaw = endA.creator?.attestation.normalizedValue ?? endA.buyer?.attestation.normalizedValue;
  const startMs = Date.parse(String(startRaw));
  const endMs = Date.parse(String(endRaw));
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;
  // Attested instants are inclusive of the stated end moment.
  return { startMs, endExclusiveMs: endMs + 1, timezone: 'UTC', endInclusive: true };
}

function observedDeliveryWindow(input: EvaluationInput, atMs: number): ResolvedWindow | null {
  const first = input.observedAd.firstDeliveredAt;
  if (!first) return null;
  const last = input.observedAd.lastDeliveredAt;
  const endMs = last ? Date.parse(last) : atMs; // still delivering -> up to now
  return {
    startMs: Date.parse(first),
    endExclusiveMs: endMs + 1,
    timezone: 'UTC',
    endInclusive: true,
  };
}

/** Delivery must be entirely inside the licence, not merely overlapping it. */
function windowsOverlapStrictlyInside(delivery: ResolvedWindow, licence: ResolvedWindow): boolean {
  if (!windowsOverlap(delivery, licence)) return false;
  return delivery.startMs >= licence.startMs && delivery.endExclusiveMs <= licence.endExclusiveMs;
}

function evidenceRefsOf(assessments: readonly { creator: { attestation: Attestation } | null; buyer: { attestation: Attestation } | null }[]): string[] {
  const refs: string[] = [];
  for (const a of assessments) {
    if (a.creator?.attestation.evidenceRef) refs.push(a.creator.attestation.evidenceRef);
    if (a.buyer?.attestation.evidenceRef) refs.push(a.buyer.attestation.evidenceRef);
  }
  return [...new Set(refs)];
}

export type { ClaimKey };
