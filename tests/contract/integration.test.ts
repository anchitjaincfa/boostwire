/**
 * THE INTEGRATION PASS.
 *
 * Codex round 4: "A final integration pass is too late" — so W0 shipped executable contracts up
 * front. This file is the other half: tests that live BETWEEN workstreams, asserting that code
 * written by different agents actually agrees, not merely that it compiles together.
 *
 * Everything here is a seam that no per-workstream suite could have caught, because each side
 * passes its own tests in isolation.
 */
import { describe, it, expect } from 'vitest';

import { AdIdentity, PlatformId, adIdentityKey } from '@/lib/contract/ids';
import { encodeAdKey, decodeAdKey, reencodeAdKeyString } from '@/lib/console/adkey';
import { LANE_META } from '@/lib/queries/console';
import { Lane, IncidentState, Severity, laneOf } from '@/lib/contract/incident';
import { SIMULATOR_ACTION_COPY, SimulatorAction } from '@/lib/simulator';
import { EVIDENCE_GRADE_COPY } from '@/components/ui/EvidenceBadge';
import { presentationLabel, assess, type Attestation } from '@/lib/contract/attestation';
import type { DemoInstant } from '@/lib/contract/clock';

// ---------------------------------------------------------------------------
// SEAM: contract `adIdentityKey` uses "/", the console route uses "." — because a slash cannot
// live inside one Next.js dynamic segment. If those two ever disagree, every coverage-graph
// deep link 404s while both modules still compile and pass their own tests.
// ---------------------------------------------------------------------------
describe('ad key encoding survives the trip from engine to URL and back', () => {
  const identity = AdIdentity.parse({
    adAccountId: '7001', campaignId: '8001', adGroupId: '1798243999123456789', adId: '9101',
  });

  it('round-trips through the URL form without loss', () => {
    const decoded = decodeAdKey(encodeAdKey(identity));
    expect(decoded).toEqual(identity);
  });

  it('re-encoding the engine\'s slash form yields the same URL segment', () => {
    expect(reencodeAdKeyString(adIdentityKey(identity))).toBe(encodeAdKey(identity));
  });

  it('the "." delimiter is safe because a platform id can never contain one', () => {
    expect(PlatformId.safeParse('7001.8001').success).toBe(false);
    expect(PlatformId.safeParse('7001').success).toBe(true);
  });

  it('a 19-digit ad group id survives the URL round trip exactly', () => {
    const decoded = decodeAdKey(encodeAdKey(identity));
    expect(decoded?.adGroupId).toBe('1798243999123456789');
  });

  it('a malformed segment decodes to null rather than a partial identity', () => {
    expect(decodeAdKey('7001.8001')).toBeNull();
    expect(decodeAdKey('7001.8001.9001.9101.extra')).toBeNull();
    expect(decodeAdKey('')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// SEAM: the console renders lanes from LANE_META; the contract decides lanes in laneOf().
// A lane present in one and missing from the other is an invisible bucket of work.
// ---------------------------------------------------------------------------
describe('lane vocabulary agrees between the contract and the console', () => {
  it('LANE_META covers every Lane in the contract, and nothing extra', () => {
    expect(Object.keys(LANE_META).sort()).toEqual([...Lane.options].sort());
  });

  it('every lane the projection can emit has display copy', () => {
    const states = IncidentState.options.filter((s) => s !== 'resolved');
    const severities = Severity.options;
    const emitted = new Set<string>();
    for (const state of states) {
      for (const severity of severities) {
        const lane = laneOf(
          { severity, state, runbookDeadline: null, suppressedUntil: null, safeThrough: null },
          '2026-09-04T00:00:00.000Z',
        );
        if (lane) emitted.add(lane);
      }
    }
    for (const lane of emitted) expect(LANE_META).toHaveProperty(lane);
  });
});

// ---------------------------------------------------------------------------
// SEAM: the simulator UI sends an action name; the server implements one.
// Codex predicted this exactly: "W4 may send `change_account`; W6 implements `change_destination`."
// ---------------------------------------------------------------------------
describe('simulator action vocabulary is single-sourced', () => {
  const ACTIONS = [
    'advance_clock', 'rewind_clock', 'reset_clock',
    'revoke_authorization', 'restore_authorization',
    'move_ad_to_wrong_account', 'restore_ad_account',
    'extend_licence', 'terminate_contract', 'revoke_evidence', 'submit_stop_proof',
  ] as const;

  it('every implemented action has operator-facing copy', () => {
    for (const a of ACTIONS) expect(SIMULATOR_ACTION_COPY).toHaveProperty(a);
  });

  it('the copy map has no orphan entries describing actions that do not exist', () => {
    expect(Object.keys(SIMULATOR_ACTION_COPY).sort()).toEqual([...ACTIONS].sort());
  });

  it('an unknown action is REJECTED, not silently ignored', () => {
    // The failure this prevents: a 200 response and a simulator that appears to do nothing.
    expect(SimulatorAction.safeParse({ action: 'change_account', observedAdId: 'x' }).success).toBe(false);
  });

  it('a known action with a bad payload is rejected too', () => {
    expect(SimulatorAction.safeParse({ action: 'advance_clock', hours: -5 }).success).toBe(false);
    expect(SimulatorAction.safeParse({ action: 'advance_clock', hours: 24 }).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SEAM: the design system renders evidence grades; the contract derives them.
// A grade the contract can produce but the badge cannot render would show up blank in the UI.
// ---------------------------------------------------------------------------
describe('evidence grade vocabulary agrees between contract and design system', () => {
  const at = (s: string) => s as DemoInstant;
  const mk = (
    party: 'creator' | 'buyer', value: unknown, observedAt: string, id: string,
  ): Attestation => ({
    id, tenantId: '1444985f-a7b5-4370-9e1d-a7d185bf823a',
    subjectType: 'authorization', subjectId: '00000000-0000-4000-8000-000000000001',
    claimKey: 'authorization.window_end', normalizedValue: value,
    attestingParty: party, attestorId: 'x', recordedByActorId: 'y',
    method: 'typed_attestation', evidenceRef: null,
    observedAt, recordedAt: observedAt, supersedesId: null, revokedAt: null,
  });

  it('every grade the contract can derive has badge copy', () => {
    const now = at('2026-09-04T00:00:00.000Z');
    const fresh = '2026-09-03T00:00:00.000Z';
    const old = '2026-01-01T00:00:00.000Z';

    const produced = new Set([
      presentationLabel(assess('authorization.window_end', [], now)),
      presentationLabel(assess('authorization.window_end', [mk('creator', 'a', fresh, '1')], now)),
      presentationLabel(assess('authorization.window_end', [mk('buyer', 'a', fresh, '2')], now)),
      presentationLabel(assess('authorization.window_end', [mk('creator', 'a', fresh, '3'), mk('buyer', 'a', fresh, '4')], now)),
      presentationLabel(assess('authorization.window_end', [mk('creator', 'a', fresh, '5'), mk('buyer', 'b', fresh, '6')], now)),
      presentationLabel(assess('authorization.window_end', [mk('creator', 'a', old, '7')], now)),
    ]);

    // All six states are reachable — the badge is not carrying dead branches.
    expect(produced.size).toBe(6);
    for (const grade of produced) expect(EVIDENCE_GRADE_COPY).toHaveProperty(grade);
  });

  it('only `corroborated` is allowed to be the green state', () => {
    // Documented intent, asserted so a future edit cannot quietly widen it.
    expect(EVIDENCE_GRADE_COPY.corroborated).toMatch(/green/i);
    expect(EVIDENCE_GRADE_COPY.conflicting).not.toMatch(/green/i);
    expect(EVIDENCE_GRADE_COPY.stale).not.toMatch(/green/i);
  });
});
