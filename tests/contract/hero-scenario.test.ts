/**
 * THE GOLDEN END-TO-END TEST.
 *
 * A previous project shipped 545 passing tests and zero type errors and still did not work,
 * because every real bug lived in a seam and every test was per-module. This test walks the whole
 * hero scenario through the REAL engine with REAL fixtures, asserting end-to-end VALUES rather
 * than per-module behaviour.
 *
 * The scenario:
 *   creator grants 30 days
 *     -> buyer imports and observes only 7
 *     -> the two-sided diff surfaces `conflicting` and BLOCKS launch (SEV-1)
 *     -> corrected authorization clears it
 *     -> flight goes live
 *     -> renewal fails, coverage expires
 *     -> ONE incident enumerates TWO duplicate ads still consuming the post
 *     -> proof of deletion closes it
 */
import { describe, it, expect } from 'vitest';
import { evaluateCoverage, type EvaluationInput } from '@/lib/engine/coverage';
import { correlate, exposurePredicates } from '@/lib/engine/correlate';
import type { Attestation } from '@/lib/contract/attestation';
import { compile, clauseVersionId, type Constraint } from '@/lib/contract/constraints';
import { DEMO_TENANT_ID } from '@/lib/contract/tenant';
import type { DemoInstant } from '@/lib/contract/clock';

const at = (s: string) => s as DemoInstant;
const TERM_ID = '11111111-1111-4111-8111-111111111111';
const ASSET_ID = '22222222-2222-4222-8222-222222222222';
const AUTH_ID = '33333333-3333-4333-8333-333333333333';
const DEST_ID = '44444444-4444-4444-8444-444444444444';

const clause = (n: string, text: string) => ({ clauseVersionId: clauseVersionId(n, text), clauseNumber: n, text });

const TIME_CLAUSE = clause('2.1', 'The Licence runs for thirty (30) days from acceptance.');
const ADV_CLAUSE = clause('3.1', 'Use is permitted solely by the named advertiser in the named ad accounts.');
const SPEND_CLAUSE = clause('4.2', 'Media spend against the Content shall not exceed USD 5,000.');

const CONTROLS = compile(TERM_ID, [
  { constraint: { k: 'time', start: '2026-09-01', end: '2026-09-30', inclusive: true, tz: 'America/Los_Angeles' } as Constraint, clause: TIME_CLAUSE },
  { constraint: { k: 'advertiser', legalEntity: 'Northwind Provisions LLC', businessCenterId: 'BC-90210', adAccountIds: ['7001'] } as Constraint, clause: ADV_CLAUSE },
  { constraint: { k: 'spend', capUsd: 5000 } as Constraint, clause: SPEND_CLAUSE },
]);

function attestation(over: Partial<Attestation> & Pick<Attestation, 'id' | 'attestingParty' | 'claimKey' | 'normalizedValue' | 'observedAt'>): Attestation {
  return {
    tenantId: DEMO_TENANT_ID,
    subjectType: 'authorization',
    subjectId: AUTH_ID,
    attestorId: over.attestingParty === 'creator' ? 'creator:maple.and.moss' : 'buyer:media@northwind.example',
    recordedByActorId: 'operator:desk',
    method: over.attestingParty === 'creator' ? 'typed_attestation' : 'csv_import',
    evidenceRef: null,
    recordedAt: over.observedAt,
    supersedesId: null,
    revokedAt: null,
    ...over,
  } as Attestation;
}

function baseInput(over: Partial<EvaluationInput> = {}): EvaluationInput {
  return {
    tenantId: DEMO_TENANT_ID,
    licensedAssetId: ASSET_ID,
    licensedAssetLabel: 'maple.and.moss — “the only pan I kept”',
    licenseTermVersion: {
      id: '55555555-5555-4555-8555-555555555555',
      licenseTermId: TERM_ID,
      startTrigger: 'signature',
      windowStart: '2026-09-01',
      windowEnd: '2026-09-30',
      endInclusive: true,
      controllingTimezone: 'America/Los_Angeles',
      contractTerminatedAt: null,
      acceptedByCreator: true,
      acceptedByBuyer: true,
      // Both parties signed the SAME snapshot; a mismatch is tested separately below.
      acceptanceHashCreator: 'a'.repeat(64),
      acceptanceHashBuyer: 'a'.repeat(64),
    },
    compiledControls: CONTROLS,
    authorization: { id: AUTH_ID, method: 'spark_code', platformRevokedAt: null },
    destination: {
      id: DEST_ID,
      legalEntity: 'Northwind Provisions LLC',
      businessCenterId: 'BC-90210',
      adAccountIds: ['7001'],
    },
    observedAd: {
      id: '66666666-6666-4666-8666-666666666666',
      adAccountId: '7001', campaignId: '8001', adGroupId: '9001', adId: '9101',
      status: 'active',
      firstDeliveredAt: '2026-09-05T00:00:00.000Z',
      lastDeliveredAt: '2026-09-10T00:00:00.000Z',
      spendUsd: 1200,
      creativeVersionId: '77777777-7777-4777-8777-777777777777',
      creativeDerivesFromAssetId: ASSET_ID,
      creativeEdits: {},
      geo: ['US'],
    },
    attestations: [],
    windDown: null,
    ...over,
  };
}

describe('hero scenario — end to end through the real engine', () => {
  // ---- ACT 1: creator says 30 days, buyer sees 7 --------------------------
  it('ACT 1: the two-sided diff surfaces a conflict and BLOCKS launch (SEV-1, not SEV-0)', () => {
    const asOf = at('2026-09-04T12:00:00.000Z');
    const input = baseInput({
      observedAd: { ...baseInput().observedAd, status: 'unknown', firstDeliveredAt: null, lastDeliveredAt: null },
      attestations: [
        attestation({ id: 'a1', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-03T00:00:00.000Z' }),
        attestation({ id: 'a2', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-07T23:59:59.000Z', observedAt: '2026-09-04T00:00:00.000Z' }),
        attestation({ id: 'a3', attestingParty: 'creator', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-03T00:00:00.000Z' }),
        attestation({ id: 'a4', attestingParty: 'buyer', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-04T00:00:00.000Z' }),
      ],
    });

    const graph = evaluateCoverage(input, asOf);
    const authEdge = graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window')!;

    // The central distinction: a conflict is UNPROVEN, never BROKEN.
    expect(authEdge.state).toBe('unproven');
    expect(authEdge.reasonCodes).toContain('evidence_conflicting');
    expect(graph.verdict).toBe('unprovable');

    const incidents = correlate(graph, input, asOf);
    const authIncident = incidents.find((i) => i.rootCauseCode === 'AUTHORIZATION_WINDOW_CONFLICT')!;
    expect(authIncident).toBeDefined();
    // Nothing is live, so there is no exposure predicate and it must NOT be SEV-0.
    expect(authIncident.severity).toBe('SEV_1');
    expect(authIncident.exposurePredicates).toEqual([]);
  });

  // ---- ACT 2: corrected authorization clears it --------------------------
  it('ACT 2: a corrected, superseding buyer attestation clears the conflict', () => {
    const asOf = at('2026-09-06T12:00:00.000Z');
    const input = baseInput({
      attestations: [
        attestation({ id: 'a1', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-05T00:00:00.000Z' }),
        attestation({ id: 'a2', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-07T23:59:59.000Z', observedAt: '2026-09-04T00:00:00.000Z' }),
        // the correction supersedes the earlier buyer reading
        attestation({ id: 'a2b', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-06T00:00:00.000Z', supersedesId: 'a2' }),
        attestation({ id: 'a3', attestingParty: 'creator', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-05T00:00:00.000Z' }),
        attestation({ id: 'a4', attestingParty: 'buyer', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-06T00:00:00.000Z' }),
      ],
    });

    const graph = evaluateCoverage(input, asOf);
    const authEdge = graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window')!;
    expect(authEdge.state).toBe('satisfied');
    expect(graph.verdict).toBe('covered');
    expect(correlate(graph, input, asOf)).toHaveLength(0);
  });

  // ---- ACT 3: coverage expires with TWO duplicate ads still live ----------
  it('ACT 3: two duplicate ads past the boundary produce ONE incident with findings for each', () => {
    const asOf = at('2026-10-03T12:00:00.000Z'); // after the Sep 30 boundary
    const attestations = [
      attestation({ id: 'a1', attestingParty: 'creator', claimKey: 'authorization.window_end',
        normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-28T00:00:00.000Z' }),
      attestation({ id: 'a2', attestingParty: 'buyer', claimKey: 'authorization.window_end',
        normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-28T00:00:00.000Z' }),
    ];

    // The SAME licensed asset, still consumed by two ads in two different campaigns.
    const adA = baseInput({
      attestations,
      observedAd: {
        ...baseInput().observedAd,
        id: 'ad-a', campaignId: '8001', adGroupId: '9001', adId: '9101',
        status: 'active', lastDeliveredAt: '2026-10-02T00:00:00.000Z',
      },
    });
    const adB = baseInput({
      attestations,
      observedAd: {
        ...baseInput().observedAd,
        id: 'ad-b', campaignId: '8002', adGroupId: '9002', adId: '9202',
        // Must be past the boundary in UTC: the licence ends 2026-09-30 inclusive in
        // America/Los_Angeles, which is 2026-10-01T07:00Z. An earlier timestamp is still covered.
        status: 'paused', lastDeliveredAt: '2026-10-02T00:00:00.000Z',
      },
    });

    const incidentsA = correlate(evaluateCoverage(adA, asOf), adA, asOf);
    const incidentsB = correlate(evaluateCoverage(adB, asOf), adB, asOf);

    const expiryA = incidentsA.find((i) => i.rootCauseCode === 'LICENSE_TERM_ENDED')!;
    const expiryB = incidentsB.find((i) => i.rootCauseCode === 'LICENSE_TERM_ENDED')!;

    // THE DEDUPE ASSERTION. Two ads, one root cause, ONE fingerprint.
    // Scope is the licence-term boundary — deliberately not the ad ids.
    expect(expiryA.fingerprint).toBe(expiryB.fingerprint);

    // ...and it is SEV-0, because rights are invalid AND there is a real exposure predicate.
    expect(expiryA.severity).toBe('SEV_0');
    expect(expiryA.exposurePredicates).toContain('buyer_reports_active_delivery');
    expect(expiryA.exposurePredicates).toContain('delivery_observed_after_boundary');
  });

  it('ACT 3b: a PAUSED ad past the boundary is not wound down — a paused ad can be restarted', () => {
    const asOf = at('2026-10-03T12:00:00.000Z');
    const paused = baseInput({
      observedAd: { ...baseInput().observedAd, status: 'paused', lastDeliveredAt: '2026-09-29T00:00:00.000Z' },
    });
    const graph = evaluateCoverage(paused, asOf);
    const stopEdge = graph.edges.find((e) => e.predicate === 'consuming_ads_provably_stopped')!;
    expect(stopEdge.state).toBe('broken');
    expect(stopEdge.reasonCodes).toContain('stop_proof_missing');
    expect(stopEdge.explain).toMatch(/paused/i);
  });

  // ---- ACT 4: proof of deletion closes it --------------------------------
  it('ACT 4: deletion evidence satisfies the stop predicate', () => {
    const asOf = at('2026-10-05T12:00:00.000Z');
    const closed = baseInput({
      observedAd: { ...baseInput().observedAd, status: 'deleted', lastDeliveredAt: '2026-09-29T00:00:00.000Z' },
      windDown: { dueAt: '2026-10-01T00:00:00.000Z', proofArtifactId: 'artifact-deletion-001' },
    });
    const graph = evaluateCoverage(closed, asOf);
    expect(graph.edges.find((e) => e.predicate === 'consuming_ads_provably_stopped')).toBeUndefined();
    expect(exposurePredicates(closed, asOf)).not.toContain('live_before_boundary_and_stop_proof_missing');
  });
});

describe('the false-proof the creative-lineage edge exists to prevent', () => {
  it('a valid authorization for post A does NOT cover an ad running post B', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const wrongPost = baseInput({
      observedAd: {
        ...baseInput().observedAd,
        creativeDerivesFromAssetId: '99999999-9999-4999-8999-999999999999', // a DIFFERENT asset
      },
      attestations: [
        attestation({ id: 'a1', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
        attestation({ id: 'a2', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
      ],
    });
    const graph = evaluateCoverage(wrongPost, asOf);
    const lineage = graph.edges.find((e) => e.predicate === 'creative_derives_from_licensed_asset')!;
    expect(lineage.state).toBe('broken');
    expect(lineage.reasonCodes).toContain('asset_lineage_mismatch');
    expect(graph.verdict).toBe('uncovered');
  });

  it('an untraced creative is UNPROVEN, not silently covered', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const untraced = baseInput({
      observedAd: { ...baseInput().observedAd, creativeDerivesFromAssetId: null },
    });
    const lineage = evaluateCoverage(untraced, asOf).edges.find(
      (e) => e.predicate === 'creative_derives_from_licensed_asset',
    )!;
    expect(lineage.state).toBe('unproven');
  });
});

describe('wrong-account redemption', () => {
  it('an ad in an unnamed account breaks the destination edge and is SEV-0 while live', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const wrongAccount = baseInput({
      observedAd: { ...baseInput().observedAd, adAccountId: '7999' }, // not on the licence
    });
    const graph = evaluateCoverage(wrongAccount, asOf);
    const dest = graph.edges.find((e) => e.predicate === 'ad_runs_in_named_account')!;
    expect(dest.state).toBe('broken');

    const incidents = correlate(graph, wrongAccount, asOf);
    const wrong = incidents.find((i) => i.rootCauseCode === 'WRONG_ACCOUNT_REDEMPTION')!;
    expect(wrong.severity).toBe('SEV_0');
    expect(wrong.exposurePredicates).toContain('confirmed_wrong_account_redemption');
  });
});

describe('spend cap', () => {
  it('null cap means NO cap — the predicate is omitted entirely, not evaluated as zero', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const noCap = baseInput({
      compiledControls: compile(TERM_ID, [
        { constraint: { k: 'spend', capUsd: null } as Constraint, clause: SPEND_CLAUSE },
      ]),
      observedAd: { ...baseInput().observedAd, spendUsd: 999_999 },
    });
    expect(
      evaluateCoverage(noCap, asOf).edges.find((e) => e.predicate === 'spend_within_cap'),
    ).toBeUndefined();
  });

  it('an exceeded cap quotes the clause number that produced it', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const over = baseInput({ observedAd: { ...baseInput().observedAd, spendUsd: 7500 } });
    const edge = evaluateCoverage(over, asOf).edges.find((e) => e.predicate === 'spend_within_cap')!;
    expect(edge.state).toBe('broken');
    expect(edge.explain).toContain('clause 4.2');
    expect(edge.sourceClauseId).toBe(SPEND_CLAUSE.clauseVersionId);
  });
});

describe('account-level grants', () => {
  it('flags that the platform grant is broader than the commercial licence', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const accountLevel = baseInput({
      authorization: { id: AUTH_ID, method: 'account_level', platformRevokedAt: null },
    });
    const edge = evaluateCoverage(accountLevel, asOf).edges.find(
      (e) => e.predicate === 'grant_not_broader_than_licence',
    )!;
    expect(edge.state).toBe('unproven');
    expect(edge.reasonCodes).toContain('grant_broader_than_license');
  });
});

describe('platform revocation vs contractual termination are distinct', () => {
  it('revoking the authorization does not terminate the contract', () => {
    const asOf = at('2026-09-15T12:00:00.000Z');
    const revoked = baseInput({
      authorization: { id: AUTH_ID, method: 'spark_code', platformRevokedAt: '2026-09-12T00:00:00.000Z' },
    });
    const graph = evaluateCoverage(revoked, asOf);
    expect(graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window')!.reasonCodes)
      .toContain('platform_revoked');
    // The contract edge is untouched.
    expect(graph.edges.find((e) => e.predicate === 'contract_not_terminated')!.state).toBe('satisfied');
  });

  it('terminating the contract does not disable the code', () => {
    const asOf = at('2026-09-15T12:00:00.000Z');
    const terminated = baseInput({
      licenseTermVersion: { ...baseInput().licenseTermVersion, contractTerminatedAt: '2026-09-12T00:00:00.000Z' },
      // Both window_start AND window_end must be corroborated: the engine will not call an
      // authorization proven on half the window.
      attestations: [
        attestation({ id: 'a1', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
        attestation({ id: 'a2', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T23:59:59.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
        attestation({ id: 'a3', attestingParty: 'creator', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
        attestation({ id: 'a4', attestingParty: 'buyer', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
      ],
    });
    const graph = evaluateCoverage(terminated, asOf);
    expect(graph.edges.find((e) => e.predicate === 'contract_not_terminated')!.state).toBe('broken');
    // The authorization is still technically live — that gap is the point.
    expect(graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window')!.state)
      .toBe('satisfied');
  });
});

describe('agreeing on the authorization window is not the same as delivering inside it', () => {
  // Found by an adversarial review of the INTEGRATED code: the authorization edge proved that both
  // parties agreed on the window values, but never compared the observed delivery interval against
  // them. An ad that ran after the grant lapsed therefore read as `satisfied` purely because the
  // two sides agreed on when it lapsed.
  const corroborated = (endValue: string) => [
    attestation({ id: 'w1', attestingParty: 'creator', claimKey: 'authorization.window_start',
      normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-20T00:00:00.000Z' }),
    attestation({ id: 'w2', attestingParty: 'buyer', claimKey: 'authorization.window_start',
      normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-20T00:00:00.000Z' }),
    attestation({ id: 'w3', attestingParty: 'creator', claimKey: 'authorization.window_end',
      normalizedValue: endValue, observedAt: '2026-09-20T00:00:00.000Z' }),
    attestation({ id: 'w4', attestingParty: 'buyer', claimKey: 'authorization.window_end',
      normalizedValue: endValue, observedAt: '2026-09-20T00:00:00.000Z' }),
  ];

  it('BREAKS when corroborated dates show delivery ran past the granted window', () => {
    const asOf = at('2026-09-22T00:00:00.000Z');
    const input = baseInput({
      // Both sides agree the grant ended Sep 8 — and the ad delivered until Sep 15.
      attestations: corroborated('2026-09-08T00:00:00.000Z'),
      observedAd: {
        ...baseInput().observedAd,
        firstDeliveredAt: '2026-09-05T00:00:00.000Z',
        lastDeliveredAt: '2026-09-15T00:00:00.000Z',
      },
    });
    const edge = evaluateCoverage(input, asOf).edges.find(
      (e) => e.predicate === 'delivery_within_authorization_window',
    )!;
    expect(edge.state).toBe('broken');
    expect(edge.reasonCodes).toContain('outside_window');
  });

  it('stays satisfied when delivery is genuinely inside the corroborated window', () => {
    const asOf = at('2026-09-22T00:00:00.000Z');
    const input = baseInput({
      attestations: corroborated('2026-09-30T00:00:00.000Z'),
      observedAd: {
        ...baseInput().observedAd,
        firstDeliveredAt: '2026-09-05T00:00:00.000Z',
        lastDeliveredAt: '2026-09-15T00:00:00.000Z',
      },
    });
    const edge = evaluateCoverage(input, asOf).edges.find(
      (e) => e.predicate === 'delivery_within_authorization_window',
    )!;
    expect(edge.state).toBe('satisfied');
  });

  it('an UNPROVEN window can never be used to conclude delivery was out of bounds', () => {
    const asOf = at('2026-09-22T00:00:00.000Z');
    const input = baseInput({
      // Only the creator attests, so nothing is corroborated.
      attestations: [
        attestation({ id: 'w1', attestingParty: 'creator', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-20T00:00:00.000Z' }),
        attestation({ id: 'w3', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-08T00:00:00.000Z', observedAt: '2026-09-20T00:00:00.000Z' }),
      ],
      observedAd: {
        ...baseInput().observedAd,
        firstDeliveredAt: '2026-09-05T00:00:00.000Z',
        lastDeliveredAt: '2026-09-15T00:00:00.000Z',
      },
    });
    const edge = evaluateCoverage(input, asOf).edges.find(
      (e) => e.predicate === 'delivery_within_authorization_window',
    )!;
    // Not `broken`: one-sided evidence is not proof of a violation.
    expect(edge.state).toBe('unproven');
  });
});

describe('two signatures on two different documents are not an agreement', () => {
  // Found by an adversarial review of the integrated code: the engine counted acceptance ROWS, so
  // a creator who signed one snapshot and a buyer who signed another (mid-amendment, say) together
  // unlocked release, despite there being no meeting of minds.
  it('BREAKS when the two acceptance content hashes differ', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const input = baseInput({
      licenseTermVersion: {
        ...baseInput().licenseTermVersion,
        acceptanceHashCreator: 'a'.repeat(64),
        acceptanceHashBuyer: 'b'.repeat(64),
      },
    });
    const edge = evaluateCoverage(input, asOf).edges.find(
      (e) => e.predicate === 'term_accepted_by_both_parties',
    )!;
    expect(edge.state).toBe('broken');
    expect(edge.reasonCodes).toContain('acceptance_terms_mismatch');
  });

  it('BREAKS when only one party has accepted at all', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const input = baseInput({
      licenseTermVersion: {
        ...baseInput().licenseTermVersion,
        acceptedByBuyer: false,
        acceptanceHashBuyer: null,
      },
    });
    const edge = evaluateCoverage(input, asOf).edges.find(
      (e) => e.predicate === 'term_accepted_by_both_parties',
    )!;
    expect(edge.state).toBe('broken');
    expect(edge.reasonCodes).toContain('one_sided_only');
  });
});

describe('an obligation nothing checks must never read as covered', () => {
  // Found by an adversarial review: accepted terms can carry placement, landing-page/CTA, claims or
  // exclusivity controls that the engine has no evaluator for. With every other edge satisfied the
  // verdict became `covered` — the system asserting compliance with a rule it never examined.
  const withClaims = () =>
    baseInput({
      compiledControls: compile(TERM_ID, [
        { constraint: { k: 'time', start: '2026-09-01', end: '2026-09-30', inclusive: true, tz: 'America/Los_Angeles' } as Constraint, clause: TIME_CLAUSE },
        { constraint: { k: 'advertiser', legalEntity: 'Northwind Provisions LLC', businessCenterId: 'BC-90210', adAccountIds: ['7001'] } as Constraint, clause: ADV_CLAUSE },
        { constraint: { k: 'claims', forbidden: ['health'] } as Constraint, clause: clause('6.1', 'No health claims.') },
      ]),
      attestations: [
        attestation({ id: 'c1', attestingParty: 'creator', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
        attestation({ id: 'c2', attestingParty: 'buyer', claimKey: 'authorization.window_start',
          normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
        attestation({ id: 'c3', attestingParty: 'creator', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T00:00:00.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
        attestation({ id: 'c4', attestingParty: 'buyer', claimKey: 'authorization.window_end',
          normalizedValue: '2026-09-30T00:00:00.000Z', observedAt: '2026-09-09T00:00:00.000Z' }),
      ],
    });

  it('emits an unproven edge for an accepted control with no evaluator', () => {
    const graph = evaluateCoverage(withClaims(), at('2026-09-10T12:00:00.000Z'));
    const edge = graph.edges.find((e) => e.predicate === 'control_evaluated:claims')!;
    expect(edge).toBeDefined();
    expect(edge.state).toBe('unproven');
    expect(graph.verdict).not.toBe('covered');
  });

  it('a geo control with no observed geography is unproven, not omitted', () => {
    const input = baseInput({
      compiledControls: compile(TERM_ID, [
        { constraint: { k: 'geo', allow: ['US'], deny: [] } as Constraint, clause: clause('5.1', 'US only.') },
      ]),
      observedAd: { ...baseInput().observedAd, geo: [] },
    });
    const edge = evaluateCoverage(input, at('2026-09-10T12:00:00.000Z')).edges.find(
      (e) => e.predicate === 'geo_within_scope',
    )!;
    expect(edge.state).toBe('unproven');
  });
});

describe('the accepted control outranks the mutable destination row', () => {
  it('an account added to advertiser_destination later does NOT become permitted', () => {
    const input = baseInput({
      // The accepted terms named only 7001; someone has since added 7999 to the destination row.
      destination: { ...baseInput().destination, adAccountIds: ['7001', '7999'] },
      observedAd: { ...baseInput().observedAd, adAccountId: '7999' },
    });
    const edge = evaluateCoverage(input, at('2026-09-10T12:00:00.000Z')).edges.find(
      (e) => e.predicate === 'ad_runs_in_named_account',
    )!;
    expect(edge.state).toBe('broken');
    expect(edge.reasonCodes).toContain('destination_mismatch');
  });
});

describe('root cause reflects what actually happened', () => {
  const corroborated = [
    attestation({ id: 'r1', attestingParty: 'creator', claimKey: 'authorization.window_start',
      normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
    attestation({ id: 'r2', attestingParty: 'buyer', claimKey: 'authorization.window_start',
      normalizedValue: '2026-09-01T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
    attestation({ id: 'r3', attestingParty: 'creator', claimKey: 'authorization.window_end',
      normalizedValue: '2026-09-30T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
    attestation({ id: 'r4', attestingParty: 'buyer', claimKey: 'authorization.window_end',
      normalizedValue: '2026-09-30T00:00:00.000Z', observedAt: '2026-09-14T00:00:00.000Z' }),
  ];

  it('a revoked grant is AUTHORIZATION_REVOKED, not a window conflict', () => {
    const asOf = at('2026-09-15T12:00:00.000Z');
    const input = baseInput({
      authorization: { id: AUTH_ID, method: 'spark_code', platformRevokedAt: '2026-09-12T00:00:00.000Z' },
      attestations: corroborated,
    });
    const incidents = correlate(evaluateCoverage(input, asOf), input, asOf);
    expect(incidents.map((i) => i.rootCauseCode)).toContain('AUTHORIZATION_REVOKED');
    expect(incidents.map((i) => i.rootCauseCode)).not.toContain('AUTHORIZATION_WINDOW_CONFLICT');
  });

  it('a one-sided acceptance is not reported as an ended licence', () => {
    const asOf = at('2026-09-10T12:00:00.000Z');
    const input = baseInput({
      licenseTermVersion: {
        ...baseInput().licenseTermVersion,
        acceptedByBuyer: false, acceptanceHashBuyer: null,
      },
      attestations: corroborated,
    });
    const incidents = correlate(evaluateCoverage(input, asOf), input, asOf);
    expect(incidents.map((i) => i.rootCauseCode)).toContain('LICENSE_NOT_YET_STARTED');
  });
});
