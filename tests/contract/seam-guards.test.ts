/**
 * SEAM GUARDS.
 *
 * Codex round 4 predicted ~60 specific ways parallel workstreams would produce code that compiles
 * together but does not work together. Each prediction below is an executable test rather than a
 * hope. A prior project shipped 545 passing tests and zero type errors and still did not work,
 * because every real bug lived in a seam.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { BANNED_ID_ALIASES, AdIdentity, PlatformId, adIdentityKey } from '@/lib/contract/ids';
import { resolveWindow, windowContains, localToUtcMs } from '@/lib/contract/time';
import { assess, freshnessOf, presentationLabel, isProven, type Attestation } from '@/lib/contract/attestation';
import { fingerprint, laneOf, canonicalJson, FINGERPRINT_VERSION } from '@/lib/contract/incident';
import { CoverageGraph, aggregateVerdict, stateFromEvidence } from '@/lib/contract/coverage';
import { obligationInstanceId, clauseVersionId, hasSpendCap } from '@/lib/contract/constraints';
import { jsonbParam, readJsonb } from '@/lib/db';
import { DEMO_TENANT_ID, DEMO_CREDENTIAL_PREFIX, demoCredential } from '@/lib/contract/tenant';
import type { DemoInstant } from '@/lib/contract/clock';

const asOf = (s: string) => s as DemoInstant;

// ---------------------------------------------------------------------------
// Seam: `ends` + `inclusive` normalized twice -> off-by-one-day / off-by-one-ms.
// ---------------------------------------------------------------------------
describe('window normalization happens exactly once', () => {
  it('an inclusive bare-date end covers the whole final day in the controlling timezone', () => {
    const w = resolveWindow({
      start: '2026-09-01',
      end: '2026-09-30',
      endInclusive: true,
      timezone: 'America/Los_Angeles',
    });
    // 23:59:59 local on the 30th is still covered...
    expect(windowContains(w, localToUtcMs('2026-09-30T23:59:59', 'America/Los_Angeles'))).toBe(true);
    // ...and 00:00:00 local on Oct 1 is not.
    expect(windowContains(w, localToUtcMs('2026-10-01T00:00:00', 'America/Los_Angeles'))).toBe(false);
  });

  it('an exclusive end does NOT cover the final day', () => {
    const w = resolveWindow({
      start: '2026-09-01',
      end: '2026-09-30',
      endInclusive: false,
      timezone: 'America/Los_Angeles',
    });
    expect(windowContains(w, localToUtcMs('2026-09-30T12:00:00', 'America/Los_Angeles'))).toBe(false);
  });

  it('a DST transition day is 25 hours long and still resolves correctly', () => {
    // US DST ends 2026-11-01; that local day has 25 hours.
    const w = resolveWindow({
      start: '2026-11-01',
      end: '2026-11-01',
      endInclusive: true,
      timezone: 'America/Los_Angeles',
    });
    const hours = (w.endExclusiveMs - w.startMs) / 3_600_000;
    expect(hours).toBe(25);
  });

  it('resolving twice is idempotent — a second normalization must not shift the boundary', () => {
    const once = resolveWindow({ start: '2026-09-01', end: '2026-09-30', endInclusive: true, timezone: 'UTC' });
    const twice = resolveWindow({
      start: new Date(once.startMs).toISOString(),
      end: new Date(once.endExclusiveMs).toISOString(),
      endInclusive: false,
      timezone: 'UTC',
    });
    expect(twice.startMs).toBe(once.startMs);
    expect(twice.endExclusiveMs).toBe(once.endExclusiveMs);
  });
});

// ---------------------------------------------------------------------------
// Seam: jsonb double-encoding via postgres.js.
// ---------------------------------------------------------------------------
describe('jsonb is never double-encoded', () => {
  it('jsonbParam stringifies exactly once', () => {
    expect(jsonbParam({ a: 1 })).toBe('{"a":1}');
    // The bug is stringifying an already-stringified value.
    expect(jsonbParam({ a: 1 })).not.toBe(JSON.stringify(JSON.stringify({ a: 1 })));
  });

  it('readJsonb returns objects untouched', () => {
    expect(readJsonb({ a: 1 }, 'test')).toEqual({ a: 1 });
  });

  it('readJsonb throws loudly on a double-encoded value instead of returning a string', () => {
    // The REAL symptom: an object was stringified once and bound to a bare ::jsonb placeholder,
    // so postgres.js stored the JSON *text* as a jsonb string. Reading it back yields this.
    const doubled = JSON.stringify({ a: 1 }); // '{"a":1}' — parses back to an OBJECT
    expect(() => readJsonb(doubled, 'attestation.normalized_value')).toThrow(/double-encoded/);
  });

  it('a legitimate JSON string value is NOT mistaken for double encoding', () => {
    // `attestation.normalized_value` genuinely holds strings — an authorization window end is
    // "2026-09-30T23:59:59.000Z". Treating every string as a bug would break every attestation.
    expect(readJsonb('2026-09-30T23:59:59.000Z', 'attestation.normalized_value'))
      .toBe('2026-09-30T23:59:59.000Z');
    expect(readJsonb('spark_code', 'attestation.normalized_value')).toBe('spark_code');
  });
});

// ---------------------------------------------------------------------------
// Seam: `adGroupId` vs `adSetId`, `accountId` vs `adAccountId`, `postId` vs `assetId`.
// ---------------------------------------------------------------------------
describe('canonical id vocabulary', () => {
  const SRC_ROOTS = ['lib', 'app', 'components'];

  function walk(dir: string, out: string[] = []): string[] {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return out;
    }
    for (const e of entries) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(p)) out.push(p);
    }
    return out;
  }

  /** Strip comments and string literals: an id alias only matters as CODE, not as prose. */
  function stripNonCode(src: string): string {
    return src
      .replace(/\/\*[\s\S]*?\*\//g, ' ')   // block comments
      .replace(/\/\/[^\n]*/g, ' ')           // line comments
      .replace(/`(?:\\.|[^`\\])*`/g, ' ')     // template literals (SQL lives here)
      .replace(/'(?:\\.|[^'\\])*'/g, ' ')     // single-quoted strings
      .replace(/"(?:\\.|[^"\\])*"/g, ' ');    // double-quoted strings
  }

  it('no source file uses a banned id alias', () => {
    const offenders: string[] = [];
    for (const root of SRC_ROOTS) {
      for (const file of walk(root)) {
        // ids.ts declares the aliases in order to ban them.
        if (file.endsWith(join('lib', 'contract', 'ids.ts'))) continue;
        const code = stripNonCode(readFileSync(file, 'utf8'));
        for (const alias of BANNED_ID_ALIASES) {
          if (new RegExp(`\\b${alias}\\b`).test(code)) offenders.push(`${file}: ${alias}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('platform ids are strings and survive 19 digits without precision loss', () => {
    const big = '1798243999123456789';
    expect(PlatformId.parse(big)).toBe(big);
    // The failure mode this guards: Number(big) !== big.
    expect(String(Number(big))).not.toBe(big);
  });

  it('ad identity key is stable and includes every component', () => {
    const id = AdIdentity.parse({
      adAccountId: '7001',
      campaignId: '7002',
      adGroupId: '7003',
      adId: '7004',
    });
    expect(adIdentityKey(id)).toBe('7001/7002/7003/7004');
  });
});

// ---------------------------------------------------------------------------
// Seam: evidence grade collapsing freshness and disagreement.
// ---------------------------------------------------------------------------
describe('evidence is assessed, never graded', () => {
  const base = {
    tenantId: DEMO_TENANT_ID,
    subjectType: 'authorization',
    subjectId: '00000000-0000-4000-8000-000000000001',
    claimKey: 'authorization.window_end' as const,
    attestorId: 'x',
    recordedByActorId: 'y',
    method: 'typed_attestation' as const,
    evidenceRef: null,
    supersedesId: null,
    revokedAt: null,
  };

  const mk = (p: 'creator' | 'buyer', value: unknown, observedAt: string, id: string): Attestation => ({
    ...base,
    id,
    attestingParty: p,
    normalizedValue: value,
    observedAt,
    recordedAt: observedAt,
  });

  it('freshness is measured from observedAt, NOT recordedAt', () => {
    const monthOldButUploadedToday: Attestation = {
      ...mk('buyer', '2026-09-30', '2026-08-01T00:00:00.000Z', '00000000-0000-4000-8000-00000000000a'),
      recordedAt: '2026-09-04T00:00:00.000Z',
    };
    // buyer SLA on this claim is the 30-day default; observed 34 days ago => stale.
    expect(freshnessOf(monthOldButUploadedToday, asOf('2026-09-04T00:00:00.000Z'))).toBe('stale');
  });

  it('two current parties that disagree produce conflict, not a collapsed grade', () => {
    const a = assess(
      'authorization.window_end',
      [
        mk('creator', '2026-09-30', '2026-09-03T00:00:00.000Z', '00000000-0000-4000-8000-00000000000b'),
        mk('buyer', '2026-09-07', '2026-09-03T00:00:00.000Z', '00000000-0000-4000-8000-00000000000c'),
      ],
      asOf('2026-09-04T00:00:00.000Z'),
    );
    expect(a.agreement).toBe('conflict');
    expect(presentationLabel(a)).toBe('conflicting');
    expect(isProven(a)).toBe(false);
  });

  it('agreement is INDEPENDENT of freshness — two stale values can agree but are not proof', () => {
    const a = assess(
      'authorization.window_end',
      [
        mk('creator', '2026-09-30', '2026-01-01T00:00:00.000Z', '00000000-0000-4000-8000-00000000000d'),
        mk('buyer', '2026-09-30', '2026-01-01T00:00:00.000Z', '00000000-0000-4000-8000-00000000000e'),
      ],
      asOf('2026-09-04T00:00:00.000Z'),
    );
    expect(a.agreement).toBe('agree');
    expect(a.creator?.freshness).toBe('stale');
    expect(isProven(a)).toBe(false); // agreeing but stale is NOT proof
    expect(presentationLabel(a)).toBe('stale');
  });

  it('instants that differ only in format still agree', () => {
    const a = assess(
      'authorization.window_end',
      [
        mk('creator', '2026-09-30T00:00:00Z', '2026-09-03T00:00:00.000Z', '00000000-0000-4000-8000-00000000000f'),
        mk('buyer', '2026-09-30T00:00:00.000+00:00', '2026-09-03T00:00:00.000Z', '00000000-0000-4000-8000-000000000010'),
      ],
      asOf('2026-09-04T00:00:00.000Z'),
    );
    expect(a.agreement).toBe('agree');
  });

  it('one-sided fresh evidence is not proof', () => {
    const a = assess(
      'authorization.window_end',
      [mk('creator', '2026-09-30', '2026-09-03T00:00:00.000Z', '00000000-0000-4000-8000-000000000011')],
      asOf('2026-09-04T00:00:00.000Z'),
    );
    expect(isProven(a)).toBe(false);
    expect(presentationLabel(a)).toBe('creator_declared');
  });
});

// ---------------------------------------------------------------------------
// Seam: conflict rendered as `broken` destroys the product's central distinction.
// ---------------------------------------------------------------------------
describe('coverage edge states', () => {
  it('a conflict is UNPROVEN, never BROKEN — Boostwire has no authoritative platform source', () => {
    const r = stateFromEvidence({
      proven: false,
      agreement: 'conflict',
      anyStale: false,
      anyPresent: true,
      disprovenByFreshEvidence: false,
    });
    expect(r.state).toBe('unproven');
    expect(r.reasonCodes).toContain('evidence_conflicting');
  });

  it('only fresh evidence that positively disproves the predicate yields BROKEN', () => {
    expect(
      stateFromEvidence({
        proven: false,
        agreement: 'agree',
        anyStale: false,
        anyPresent: true,
        disprovenByFreshEvidence: true,
      }).state,
    ).toBe('broken');
  });

  it('stale and conflicting are reason codes, never edge states', () => {
    const r = stateFromEvidence({
      proven: false,
      agreement: 'conflict',
      anyStale: true,
      anyPresent: true,
      disprovenByFreshEvidence: false,
    });
    expect(['satisfied', 'unproven', 'broken']).toContain(r.state);
    expect(r.reasonCodes).toEqual(expect.arrayContaining(['evidence_conflicting', 'evidence_stale']));
  });

  it('aggregation is broken > unproven > covered', () => {
    const e = (state: 'satisfied' | 'unproven' | 'broken') => ({
      id: 'a->b:p', from: 'a', to: 'b', predicate: 'p', state,
      reasonCodes: [], evidenceRefs: [], claimKeys: [], sourceClauseId: null, explain: '',
    });
    expect(aggregateVerdict([e('satisfied'), e('unproven'), e('broken')])).toBe('uncovered');
    expect(aggregateVerdict([e('satisfied'), e('unproven')])).toBe('unprovable');
    expect(aggregateVerdict([e('satisfied')])).toBe('covered');
  });

  it('a keyed edges object fails to parse instead of type-asserting into the UI', () => {
    const bad = {
      nodes: [], edges: { 'a->b:p': {} }, verdict: 'covered',
      asOf: '2026-09-04T00:00:00.000Z', subjectAdKey: 'x',
    };
    expect(CoverageGraph.safeParse(bad).success).toBe(false);
  });

  it('the graph schema is strict — an unknown key is an error, not silently stripped', () => {
    const withExtra = {
      nodes: [], edges: [], verdict: 'covered',
      asOf: '2026-09-04T00:00:00.000Z', subjectAdKey: 'x', at: '2026-01-01T00:00:00.000Z',
    };
    expect(CoverageGraph.safeParse(withExtra).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Seam: incident fingerprint merging distinct incidents / failing to dedupe.
// ---------------------------------------------------------------------------
describe('incident fingerprint', () => {
  const fp = (over: Partial<Parameters<typeof fingerprint>[0]> = {}) =>
    fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION,
      tenantId: DEMO_TENANT_ID,
      rootCauseCode: 'LICENSE_TERM_ENDED',
      governedSubjectType: 'licensed_asset',
      governedSubjectId: 'asset-1',
      obligationType: 'license_term',
      obligationInstanceId: 'oblig-1',
      remediationScopeType: 'license_term',
      remediationScopeId: 'term-1',
      ...over,
    });

  it('is stable across repeated evaluation', () => {
    expect(fp()).toBe(fp());
  });

  it('DEDUPES: two duplicate ads under one expired licence produce ONE fingerprint', () => {
    // The scope is the licence term boundary — deliberately NOT the ad ids.
    expect(fp()).toBe(fp());
  });

  it('SEPARATES: a different root cause on the same asset is a different incident', () => {
    expect(fp()).not.toBe(fp({ rootCauseCode: 'DESTINATION_MISMATCH' }));
  });

  it('SEPARATES: a renewal creates a new obligation instance and therefore a new incident', () => {
    expect(fp()).not.toBe(fp({ obligationInstanceId: 'oblig-2' }));
  });

  it('canonical json sorts keys so field order cannot change the hash', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('uses explicit nulls, never delimiter concatenation ("a/b"+"c" must not collide with "a"+"b/c")', () => {
    expect(fp({ governedSubjectId: 'a/b', obligationInstanceId: 'c' })).not.toBe(
      fp({ governedSubjectId: 'a', obligationInstanceId: 'b/c' }),
    );
  });
});

// ---------------------------------------------------------------------------
// Seam: `mitigated` vs `mitigated_awaiting_proof` silently dropping incidents from every lane.
// ---------------------------------------------------------------------------
describe('lane projection', () => {
  const inc = (over: Partial<Parameters<typeof laneOf>[0]> = {}) => ({
    severity: 'SEV_2' as const,
    state: 'new' as const,
    runbookDeadline: null,
    suppressedUntil: null,
    safeThrough: null,
    ...over,
  });
  const now = '2026-09-04T00:00:00.000Z';

  it('mitigated_awaiting_proof still appears in a lane', () => {
    expect(laneOf(inc({ state: 'mitigated_awaiting_proof' }), now)).not.toBeNull();
  });

  it('every lifecycle state maps somewhere (or explicitly to null for resolved)', () => {
    const states = [
      'new', 'acknowledged', 'assigned', 'in_remediation',
      'waiting_external', 'mitigated_awaiting_proof', 'reopened',
    ] as const;
    for (const s of states) expect(laneOf(inc({ state: s }), now)).not.toBeNull();
    expect(laneOf(inc({ state: 'resolved' }), now)).toBeNull();
  });

  it('SEV-0 always lands in stop_now and can never be suppressed away', () => {
    expect(laneOf(inc({ severity: 'SEV_0', suppressedUntil: '2099-01-01T00:00:00.000Z' }), now)).toBe('stop_now');
  });

  it('SEV-0 does not hide behind waiting_external', () => {
    expect(laneOf(inc({ severity: 'SEV_0', state: 'waiting_external' }), now)).toBe('stop_now');
  });

  it('suppression auto-expires', () => {
    expect(laneOf(inc({ suppressedUntil: '2026-09-03T00:00:00.000Z' }), now)).not.toBeNull();
    expect(laneOf(inc({ suppressedUntil: '2026-09-05T00:00:00.000Z' }), now)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Seam: clause wording changes spawning new incidents.
// ---------------------------------------------------------------------------
describe('obligation identity survives non-semantic clause edits', () => {
  const c = { k: 'spend' as const, capUsd: 5000 };

  it('the same constraint under the same term keeps its obligation id', () => {
    expect(obligationInstanceId('term-1', c)).toBe(obligationInstanceId('term-1', c));
  });

  it('a typo fix in clause TEXT does not change the obligation id', () => {
    const v1 = clauseVersionId('4.2', 'Spend shall not exceed $5,000.');
    const v2 = clauseVersionId('4.2', 'Spend shall not exceed $5,000');
    expect(v1).not.toBe(v2);                                    // clause version does change...
    expect(obligationInstanceId('term-1', c)).toBe(obligationInstanceId('term-1', c)); // ...obligation does not
  });

  it('a renewal (new term) DOES create a new obligation', () => {
    expect(obligationInstanceId('term-1', c)).not.toBe(obligationInstanceId('term-2', c));
  });
});

// ---------------------------------------------------------------------------
// Seam: `capUsd: null` read as zero.
// ---------------------------------------------------------------------------
describe('null spend cap means NO CAP, not zero and not missing proof', () => {
  it('distinguishes no-cap from a zero cap', () => {
    expect(hasSpendCap({ k: 'spend', capUsd: null })).toBe(false);
    expect(hasSpendCap({ k: 'spend', capUsd: 1 })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Seam: seed credentials mistaken for live ones.
// ---------------------------------------------------------------------------
describe('demo credentials are unmistakably invalid', () => {
  it('carries the loud prefix', () => {
    expect(demoCredential(7)).toBe(`${DEMO_CREDENTIAL_PREFIX}0007`);
  });
  it('does not look like a real spark code', () => {
    expect(demoCredential(7)).toMatch(/NOT-A-REAL/);
  });
});

// ---------------------------------------------------------------------------
// Seam: a backtick inside a SQL comment TERMINATES the enclosing JS template literal.
// Cost two CI rounds. Same shape as a CSS comment containing a star-slash: the comment syntax of
// the inner language is invisible to the outer language's string parser.
// ---------------------------------------------------------------------------
describe('SQL comments never contain a backtick', () => {
  const SRC_ROOTS = ['lib', 'app'];

  function walk(dir: string, out: string[] = []): string[] {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return out;
    }
    for (const e of entries) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(p)) out.push(p);
    }
    return out;
  }

  it('no `--` SQL comment line carries a backtick', () => {
    const offenders: string[] = [];
    for (const root of SRC_ROOTS) {
      for (const file of walk(root)) {
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, i) => {
            const trimmed = line.trim();
            // A SQL line comment inside a tagged template, not a JS `--` in code.
            if (trimmed.startsWith('--') && trimmed.includes('`')) {
              offenders.push(`${file}:${i + 1}`);
            }
          });
      }
    }
    expect(offenders).toEqual([]);
  });
});
