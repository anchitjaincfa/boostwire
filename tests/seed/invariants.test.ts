/**
 * Invariant tests for the seed corpus generator.
 *
 * These enforce the statistical contract in the task brief. They are written to FAIL if the
 * generator drifts — most assertions are structural (guaranteed by construction: e.g. "the
 * background generator never emits SEV-0") rather than tight statistical thresholds, because a
 * seeded-but-still-random corpus should not make the suite flaky. Where a genuine statistical
 * property is asserted (e.g. "larger reach -> lower engagement %"), the threshold is deliberately
 * loose — it is there to catch the model breaking, not to pin an exact number.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import type { ClaimKey } from '@/lib/contract/attestation';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { generate } from '@/lib/seed/generate';
import { buildCurated } from '@/lib/seed/curated';
import { buildCreators } from '@/lib/seed/personas';
import { buildScenarioManifest } from '@/lib/seed/SCENARIO_MANIFEST';
import { mulberry32, forkRng, uuidFrom, lognormal, zeroInflated, jitter, gaussian } from '@/lib/seed/rng';
import { screenAsset } from '@/lib/seed/screening';
import type { IncidentRow, SeedCorpus } from '@/lib/seed/types';

import { assess, presentationLabel, isProven, type Attestation } from '@/lib/contract/attestation';
import { fingerprint, FINGERPRINT_VERSION, laneOf } from '@/lib/contract/incident';
import { resolveWindow, windowContains } from '@/lib/contract/time';
import { DEMO_TENANT_ID, DEMO_CREDENTIAL_PREFIX } from '@/lib/contract/tenant';
import { jsonbParam, readJsonb } from '@/lib/db';
import type { DemoInstant } from '@/lib/contract/clock';
import { evaluateCoverage, type EvaluationInput } from '@/lib/engine/coverage';
import type { CompiledControl } from '@/lib/contract/constraints';

const DEMO_NOW = '2026-09-04T18:00:00.000Z';
const SEED = 20260904;

let corpus: SeedCorpus;

beforeAll(() => {
  corpus = generate(DEMO_NOW, SEED);
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

/**
 * `magicLinks[].expires_at` is the ONE field in the whole corpus deliberately NOT a pure function
 * of (demoNow, seed) — it reads the real wall clock (see generate.ts's walkthroughMagicLinks
 * comment and insert.ts, which re-resolves it again at insert time) precisely so that advancing
 * the demo clock can never expire an auth token. Byte-identical comparisons mask it out.
 */
function withoutWallClockFields(corpus: SeedCorpus): unknown {
  return {
    ...corpus,
    magicLinks: corpus.magicLinks.map((m) => ({ ...m, expires_at: 'MASKED' })),
  };
}

describe('determinism', () => {
  it('the same (demoNow, seed) produces byte-identical output', () => {
    const a = generate(DEMO_NOW, SEED);
    const b = generate(DEMO_NOW, SEED);
    expect(JSON.stringify(withoutWallClockFields(a))).toBe(JSON.stringify(withoutWallClockFields(b)));
  });

  it('calling generate() twice in a row does not leak state between calls', () => {
    // Regression guard for the module-scope accumulator bug class: renewal-gap incidents (and
    // anything else built inside a loop) must not silently double up on a second call.
    const a = generate(DEMO_NOW, SEED);
    const b = generate(DEMO_NOW, SEED);
    expect(a.incidents.length).toBe(b.incidents.length);
    expect(a.licenseTermVersions.length).toBe(b.licenseTermVersions.length);
  });

  it('a different seed changes the output', () => {
    const a = generate(DEMO_NOW, SEED);
    const b = generate(DEMO_NOW, SEED + 1);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('a different demoNow rebases dates without changing the cast of characters', () => {
    const later = generate('2026-10-15T09:00:00.000Z', SEED);
    expect(later.creators.map((c) => c.handle).sort()).toEqual(corpus.creators.map((c) => c.handle).sort());
    expect(later.brands.map((b) => b.name).sort()).toEqual(corpus.brands.map((b) => b.name).sort());
  });

  it('rng.mulberry32 / forkRng are themselves deterministic', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
    expect(forkRng(1, 'x')()).toBe(forkRng(1, 'x')());
    expect(forkRng(1, 'x')()).not.toBe(forkRng(1, 'y')());
  });
});

// ---------------------------------------------------------------------------
// Target volume
// ---------------------------------------------------------------------------

describe('target volume', () => {
  it('~4 brands (exactly 4, all reused by curated scenarios rather than duplicated)', () => {
    expect(corpus.brands.length).toBe(4);
  });

  it('~60 creators', () => {
    expect(corpus.creators.length).toBeGreaterThanOrEqual(58);
    expect(corpus.creators.length).toBeLessThanOrEqual(72);
  });

  it('creators.length === background creators + curated creators, exactly (a relationship, not a literal)', () => {
    // Adding (or removing) a curated fixture — like the healthy-reference creator — must never
    // require hand-updating a hardcoded total here. Re-derives BOTH sides from the actual
    // generator functions rather than hardcoding either count, so this cannot go stale the way a
    // literal total would.
    const backgroundCreators = buildCreators(SEED, 54); // same call generate.ts makes
    const curatedForCount = buildCurated(DEMO_NOW, DEMO_TENANT_ID, corpus.brands, corpus.destinations);
    expect(corpus.creators.length).toBe(backgroundCreators.length + curatedForCount.creators.length);
  });

  it('~160 posts (licensed assets)', () => {
    expect(corpus.licensedAssets.length).toBeGreaterThanOrEqual(155);
    expect(corpus.licensedAssets.length).toBeLessThanOrEqual(175);
  });

  it('licensedAssets.length === background assets + curated assets, exactly', () => {
    // BACKGROUND_ASSET_TARGET matches the literal `160` passed to buildLicensedAssets(...) in
    // generate.ts — distributeCounts() always allocates exactly that many regardless of seed or
    // demoNow, so this is a real (independently-sourced) check, not a tautology: it would catch
    // either side drifting without needing buildLicensedAssets to be exported for direct re-use.
    const BACKGROUND_ASSET_TARGET = 160;
    const curatedForCount = buildCurated(DEMO_NOW, DEMO_TENANT_ID, corpus.brands, corpus.destinations);
    expect(corpus.licensedAssets.length).toBe(BACKGROUND_ASSET_TARGET + curatedForCount.licensedAssets.length);
  });

  it('deals exist across every stage', () => {
    const stages: Set<string> = new Set(Object.values(corpus.meta.dealStageByAssetId));
    for (const s of ['screened', 'offered', 'accepted', 'authorized', 'imported', 'delivered', 'expired']) {
      expect(stages.has(s)).toBe(true);
    }
  });

  it('every id column that must be a uuid actually is one', () => {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const c of corpus.creators) expect(c.id).toMatch(uuidRe);
    for (const i of corpus.incidents) expect(i.id).toMatch(uuidRe);
    expect(corpus.tenant.id).toBe(DEMO_TENANT_ID);
  });
});

// ---------------------------------------------------------------------------
// Metric correlation
// ---------------------------------------------------------------------------

describe('metric correlation', () => {
  it('likes exceed comments, which are usually >= shares, across the corpus in aggregate', () => {
    let likesGteComments = 0;
    let commentsGteShares = 0;
    let n = 0;
    for (const s of corpus.metricSnapshots) {
      if (s.likes == null || s.comments == null) continue;
      n++;
      if (s.likes >= s.comments) likesGteComments++;
      if (s.shares != null && s.comments >= s.shares) commentsGteShares++;
    }
    expect(n).toBeGreaterThan(200);
    expect(likesGteComments / n).toBeGreaterThan(0.85);
    expect(commentsGteShares / n).toBeGreaterThan(0.6); // "genuine noisy exceptions" allowed
  });

  it('every component is plausible relative to views (never exceeds views)', () => {
    for (const s of corpus.metricSnapshots) {
      if (s.views == null) continue;
      if (s.likes != null) expect(s.likes).toBeLessThanOrEqual(s.views);
      if (s.comments != null) expect(s.comments).toBeLessThanOrEqual(s.views);
      if (s.shares != null) expect(s.shares).toBeLessThanOrEqual(s.views);
    }
  });

  it('shares/comments/saves are zero-inflated at low view counts', () => {
    const low = corpus.metricSnapshots.filter((s) => s.views != null && s.views < 500 && s.comments != null);
    const zeroFraction = low.filter((s) => s.comments === 0).length / Math.max(1, low.length);
    expect(low.length).toBeGreaterThan(20);
    expect(zeroFraction).toBeGreaterThan(0.15);
  });

  it('larger reach has lower percentage engagement on average, with noisy exceptions', () => {
    const withEr = corpus.metricSnapshots
      .filter((s) => s.views != null && s.views > 0 && s.likes != null)
      .map((s) => ({ views: s.views as number, er: (s.likes as number) / (s.views as number) }));
    const sorted = withEr.slice().sort((a, b) => a.views - b.views);
    const lowGroup = sorted.slice(0, Math.floor(sorted.length / 3));
    const highGroup = sorted.slice(-Math.floor(sorted.length / 3));
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const lowAvgEr = avg(lowGroup.map((x) => x.er));
    const highAvgEr = avg(highGroup.map((x) => x.er));
    expect(lowAvgEr).toBeGreaterThan(highAvgEr);
    // Not a monotonic law — some individual high-reach snapshots must still beat some low-reach ones.
    const highBeatsSomeLow = highGroup.some((h) => lowGroup.some((l) => h.er > l.er));
    expect(highBeatsSomeLow).toBe(true);
  });

  it('followers influence but do not determine views (imperfect correlation)', () => {
    const followersById = new Map(corpus.creators.map((c) => [c.id, c.followers]));
    const pairs: [number, number][] = [];
    for (const asset of corpus.licensedAssets) {
      const followers = followersById.get(asset.creator_id);
      if (!followers) continue;
      const snaps = corpus.metricSnapshots.filter((s) => s.licensed_asset_id === asset.id && s.views != null);
      if (!snaps.length) continue;
      const finalViews = snaps.reduce((max, s) => Math.max(max, s.views as number), 0);
      pairs.push([followers, finalViews]);
    }
    expect(pairs.length).toBeGreaterThan(50);
    const r = pearson(pairs.map((p) => p[0]), pairs.map((p) => p[1]));
    expect(r).toBeGreaterThan(0.05); // followers DO influence...
    expect(r).toBeLessThan(0.95); // ...but do not determine (never near-1 / linear)
  });

  it('price is not a linear function of followers', () => {
    const priceByFollowers = corpus.licenseTerms
      .map((lt) => {
        const v1 = corpus.licenseTermVersions.find((v) => v.license_term_id === lt.id && v.version_no === 1);
        const followers = corpus.creators.find((c) => c.id === lt.creator_id)?.followers;
        return v1 && followers ? ([followers, v1.price_usd] as [number, number]) : null;
      })
      .filter((x): x is [number, number] => x !== null);
    expect(priceByFollowers.length).toBeGreaterThan(30);
    const r = pearson(priceByFollowers.map((p) => p[0]), priceByFollowers.map((p) => p[1]));
    expect(r).toBeLessThan(0.95);
    // Two creators with near-identical followers must NOT always get near-identical prices.
    const sorted = priceByFollowers.slice().sort((a, b) => a[0] - b[0]);
    let foundVariance = false;
    for (let i = 1; i < sorted.length; i++) {
      const [f0, p0] = sorted[i - 1];
      const [f1, p1] = sorted[i];
      if (f1 > 0 && Math.abs(f1 - f0) / f1 < 0.05 && Math.abs(p1 - p0) / Math.max(p0, 1) > 0.1) {
        foundVariance = true;
        break;
      }
    }
    expect(foundVariance).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Metric time series
// ---------------------------------------------------------------------------

describe('metric time series', () => {
  it('observation intervals are irregular, not a fixed cadence', () => {
    const byAsset = groupBy(corpus.metricSnapshots, (s) => s.licensed_asset_id);
    let checked = 0;
    for (const snaps of byAsset.values()) {
      if (snaps.length < 3) continue;
      const times = snaps.map((s) => Date.parse(s.observed_at)).sort((a, b) => a - b);
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      const uniqueGaps = new Set(gaps.map((g) => Math.round(g / 3_600_000))); // hour-resolution
      if (uniqueGaps.size > 1) checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('cumulative views only decrease on a row explicitly flagged is_correction', () => {
    const byAsset = groupBy(corpus.metricSnapshots, (s) => s.licensed_asset_id);
    let sawADrop = false;
    for (const snaps of byAsset.values()) {
      const ordered = snaps.slice().sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
      for (let i = 1; i < ordered.length; i++) {
        const prev = ordered[i - 1];
        const cur = ordered[i];
        if (prev.views == null || cur.views == null) continue;
        if (cur.views < prev.views) {
          sawADrop = true;
          expect(cur.is_correction).toBe(true);
        }
      }
    }
    expect(sawADrop).toBe(true); // the corpus must actually contain at least one correction event
  });

  it('some snapshots have partially unavailable (null) metrics', () => {
    const withNull = corpus.metricSnapshots.filter(
      (s) => s.likes == null || s.comments == null || s.shares == null || s.saves == null,
    );
    expect(withNull.length).toBeGreaterThan(10);
  });

  it('older posts have proportionally fewer, sparser recent snapshots than freshly-posted ones (plateau)', () => {
    const now = Date.parse(DEMO_NOW);
    const byAsset = groupBy(corpus.metricSnapshots, (s) => s.licensed_asset_id);
    const assetById = new Map(corpus.licensedAssets.map((a) => [a.id, a]));
    let oldPostsWithGap = 0;
    let oldPostsChecked = 0;
    for (const [assetId, snaps] of byAsset) {
      const asset = assetById.get(assetId);
      if (!asset) continue;
      const ageDays = (now - Date.parse(asset.posted_at)) / 86_400_000;
      if (ageDays < 60 || snaps.length < 2) continue;
      oldPostsChecked++;
      const times = snaps.map((s) => Date.parse(s.observed_at)).sort((a, b) => a - b);
      const lastGapDays = (now - times[times.length - 1]) / 86_400_000;
      if (lastGapDays > 3) oldPostsWithGap++;
    }
    expect(oldPostsChecked).toBeGreaterThan(10);
    expect(oldPostsWithGap / oldPostsChecked).toBeGreaterThan(0.3);
  });
});

// ---------------------------------------------------------------------------
// Dates: causal ordering, cohorts, boundary fixtures
// ---------------------------------------------------------------------------

describe('dates', () => {
  it('strict causal ordering holds for every deal that reached authorization or beyond', () => {
    const byLicenseTerm = groupBy(corpus.acceptanceRecords, (r) => r.license_term_version_id);
    let checked = 0;
    for (const lt of corpus.licenseTerms) {
      const v1 = corpus.licenseTermVersions.find((v) => v.license_term_id === lt.id && v.version_no === 1);
      if (!v1) continue;
      const offeredAt = Date.parse(lt.created_at);
      expect(Date.parse(v1.created_at)).toBeGreaterThanOrEqual(offeredAt - 1000);

      const accepts = byLicenseTerm.get(v1.id) ?? [];
      for (const acc of accepts) {
        expect(Date.parse(acc.accepted_at)).toBeGreaterThanOrEqual(offeredAt - 1000);
      }
      const auth = corpus.authorizationGrants.find((a) => a.license_term_id === lt.id);
      if (auth && accepts.length === 2) {
        const latestAccept = Math.max(...accepts.map((a) => Date.parse(a.accepted_at)));
        expect(Date.parse(auth.created_at)).toBeGreaterThanOrEqual(latestAccept - 1000);
        checked++;
      }
      const manifest = corpus.importManifests.find((m) =>
        corpus.observedAds.some((o) => o.manifest_id === m.id) && auth && Date.parse(m.committed_at) >= Date.parse(auth.created_at) - 1000,
      );
      if (auth && manifest) {
        expect(Date.parse(manifest.committed_at)).toBeGreaterThanOrEqual(Date.parse(auth.created_at) - 1000);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('posts cluster around launch cohorts rather than a uniform spread', () => {
    const now = Date.parse(DEMO_NOW);
    const ageDaysBuckets = new Map<number, number>();
    for (const a of corpus.licensedAssets) {
      const ageDays = Math.round((now - Date.parse(a.posted_at)) / 86_400_000 / 10) * 10; // bucket to nearest 10 days
      ageDaysBuckets.set(ageDays, (ageDaysBuckets.get(ageDays) ?? 0) + 1);
    }
    const counts = [...ageDaysBuckets.values()].sort((a, b) => b - a);
    const top3Share = counts.slice(0, 3).reduce((a, b) => a + b, 0) / corpus.licensedAssets.length;
    // A uniform spread over ~150 days in 10-day buckets would put ~2% of mass in the top 3
    // buckets; clustering should put substantially more than that there.
    expect(top3Share).toBeGreaterThan(0.15);
  });

  it('response times range from hours to weeks', () => {
    const deltasHours: number[] = [];
    for (const lt of corpus.licenseTerms) {
      const v1 = corpus.licenseTermVersions.find((v) => v.license_term_id === lt.id && v.version_no === 1);
      const accepts = v1 ? corpus.acceptanceRecords.filter((a) => a.license_term_version_id === v1.id) : [];
      const buyer = accepts.find((a) => a.party === 'buyer');
      const creator = accepts.find((a) => a.party === 'creator');
      if (buyer && creator) {
        deltasHours.push((Date.parse(buyer.accepted_at) - Date.parse(creator.accepted_at)) / 3_600_000);
      }
    }
    expect(deltasHours.length).toBeGreaterThan(20);
    expect(Math.min(...deltasHours)).toBeLessThan(48); // some responses within ~2 days
    // The buyer-response delay is generate.ts#responseDelayMs(rng, 30) — a lognormal with median
    // 30h, sigma 0.9. A literal "past one week" (168h) bound is a real tail event (~3% per draw)
    // that a single seed's ~85 accepted-stage samples will usually, but not always, clear — that
    // is exactly the kind of seed-fragile literal the coordinator flagged. 72h (3 days, ~16.5%
    // per draw) is still a genuine multi-day drag, not same-day, and is virtually certain
    // (P(none exceed) < 1e-6) to be exceeded by at least one of ~85 samples for any seed.
    expect(Math.max(...deltasHours)).toBeGreaterThan(72);
  });

  it('includes an inclusive-end / midnight-boundary fixture that resolves correctly', () => {
    const asset = corpus.licensedAssets.find((a) => a.platform_url.includes('owen.cooks'));
    expect(asset).toBeTruthy();
    const lt = corpus.licenseTerms.find((l) => l.licensed_asset_id === asset!.id)!;
    const v1 = corpus.licenseTermVersions.find((v) => v.license_term_id === lt.id)!;
    const resolved = resolveWindow({
      start: v1.window_start, end: v1.window_end, endInclusive: true, timezone: v1.controlling_timezone,
    });
    const ad = corpus.observedAds.find((o) => o.status === 'ended' && corpus.creativeVersions.some((cv) => cv.id === o.creative_version_id && cv.licensed_asset_id === asset!.id))!;
    expect(ad).toBeTruthy();
    const lastMs = Date.parse(ad.last_delivered_at!);
    expect(windowContains(resolved, lastMs)).toBe(true);
    expect(windowContains(resolved, lastMs + 2000)).toBe(false); // one second later, outside
  });

  it('includes a DST boundary fixture at the literal 2026-11-01 transition', () => {
    const v1 = corpus.licenseTermVersions.find((v) => v.window_end === '2026-11-01');
    expect(v1).toBeTruthy();
    const resolved = resolveWindow({
      start: v1!.window_start, end: v1!.window_end, endInclusive: true, timezone: v1!.controlling_timezone,
    });
    const hours = (resolved.endExclusiveMs - Date.parse('2026-11-01T00:00:00-07:00')) / 3_600_000;
    // The final calendar day of a DST-rollback window is 25 hours long.
    expect(Math.round(hours)).toBe(25);
  });

  it('includes a renewal-gap case where the new term starts strictly after the old one ended', () => {
    const gapVersions = corpus.licenseTermVersions.filter((v) => v.version_no === 2 && v.supersedes_id !== null);
    let foundGap = false;
    for (const v2 of gapVersions) {
      const v1 = corpus.licenseTermVersions.find((v) => v.id === v2.supersedes_id);
      if (!v1) continue;
      const v1End = resolveWindow({ start: v1.window_start, end: v1.window_end, endInclusive: v1.end_inclusive, timezone: v1.controlling_timezone }).endExclusiveMs;
      const v2Start = resolveWindow({ start: v2.window_start, end: v2.window_end, endInclusive: v2.end_inclusive, timezone: v2.controlling_timezone }).startMs;
      if (v2Start > v1End + 24 * 3_600_000) foundGap = true; // more than a day's gap
    }
    expect(foundGap).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Funnel tapers
// ---------------------------------------------------------------------------

describe('funnel tapers', () => {
  it('each stage is strictly smaller than the one before it', () => {
    const f = corpus.meta.funnel;
    expect(f.sourced).toBeGreaterThan(f.screened);
    expect(f.screened).toBeGreaterThan(f.offered);
    expect(f.offered).toBeGreaterThan(f.accepted);
    expect(f.accepted).toBeGreaterThan(f.authorized);
    expect(f.authorized).toBeGreaterThan(f.imported);
    expect(f.imported).toBeGreaterThan(f.delivered);
  });

  it('the live/delivering cohort is small relative to the sourced pool', () => {
    const f = corpus.meta.funnel;
    expect(f.delivered).toBeGreaterThan(0);
    expect(f.delivered / f.sourced).toBeLessThan(0.25);
  });

  it('includes real abandoned / expired / superseded records, not just successes', () => {
    const stages = Object.values(corpus.meta.dealStageByAssetId);
    expect(stages.filter((s) => s === 'offered').length).toBeGreaterThan(0); // stalled at offer
    expect(stages.filter((s) => s === 'expired').length).toBeGreaterThan(0);
    const rejectedAds = corpus.observedAds.filter((a) => a.status === 'rejected');
    expect(rejectedAds.length).toBeGreaterThan(0);
    const superseded = corpus.licenseTermVersions.filter((v) => v.supersedes_id !== null);
    expect(superseded.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Healthy cases dominate
// ---------------------------------------------------------------------------

describe('healthy cases dominate', () => {
  it('exactly 3 SEV-0 incidents, all curated — the background generator never manufactures one', () => {
    const sev0 = corpus.incidents.filter((i) => i.severity === 'SEV_0');
    expect(sev0.length).toBe(3);
  });

  it('SEV-1 (block) population is modest relative to the deal pipeline', () => {
    const sev1 = corpus.incidents.filter((i) => i.severity === 'SEV_1');
    const dealCount = Object.keys(corpus.meta.dealStageByAssetId).length;
    expect(sev1.length).toBeLessThan(dealCount * 0.15);
  });

  it('most offered-or-further deals carry zero incidents', () => {
    // The 4 curated root causes never appear in background-generated incidents (screening and
    // renewal-gap detectors use a disjoint set of root causes) — this makes background incident
    // count a clean, robust proxy for "how many deals got flagged", without needing an
    // incident -> asset foreign key the schema deliberately does not have.
    const curatedRootCauses = new Set([
      'AUTHORIZATION_WINDOW_CONFLICT', 'LICENSE_TERM_ENDED', 'WRONG_ACCOUNT_REDEMPTION', 'AUTHORIZATION_REVOKED',
    ]);
    const backgroundIncidentCount = corpus.incidents.filter((i) => !curatedRootCauses.has(i.root_cause_code)).length;
    const totalDeals = Object.keys(corpus.meta.dealStageByAssetId).filter(
      (id) => corpus.meta.dealStageByAssetId[id] !== 'screened',
    ).length;
    expect(totalDeals).toBeGreaterThan(0);
    // Each background incident maps to at most one asset (one screening incident per asset, one
    // renewal-gap incident per renewed asset) — so this ratio directly bounds the incident-tagged
    // fraction of the pipeline. Loose bound: fewer than 30%.
    expect(backgroundIncidentCount / totalDeals).toBeLessThan(0.3);
  });

  it('SEV-0 requires an exposure predicate on top of invalid rights', () => {
    for (const i of corpus.incidents.filter((x) => x.severity === 'SEV_0')) {
      expect(i.exposure_predicates.length).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Relationships repeat
// ---------------------------------------------------------------------------

describe('relationships repeat', () => {
  it('several posts per creator, and at least one power creator with many', () => {
    const counts = groupBy(corpus.licensedAssets, (a) => a.creator_id);
    const withMultiple = [...counts.values()].filter((v) => v.length >= 2).length;
    expect(withMultiple).toBeGreaterThan(15);
    expect(Math.max(...[...counts.values()].map((v) => v.length))).toBeGreaterThanOrEqual(4);
  });

  it('several creators per brand (via destinations reused across license terms)', () => {
    const destToCreators = groupBy(corpus.licenseTerms, (lt) => lt.destination_id);
    const multi = [...destToCreators.values()].filter((v) => new Set(v.map((lt) => lt.creator_id)).size >= 2);
    expect(multi.length).toBeGreaterThan(0);
  });

  it('destinations are reused across multiple license terms', () => {
    const byDest = groupBy(corpus.licenseTerms, (lt) => lt.destination_id);
    const reused = [...byDest.values()].filter((v) => v.length >= 2).length;
    expect(reused).toBeGreaterThan(3);
  });

  it('the hero brand (Ferro Fitness) is reused by a second curated creator (DST fixture)', () => {
    const ferro = corpus.brands.find((b) => b.name === 'Ferro Fitness')!;
    const dests = corpus.destinations.filter((d) => d.brand_id === ferro.id).map((d) => d.id);
    const creatorsOnFerro = new Set(
      corpus.licenseTerms.filter((lt) => dests.includes(lt.destination_id)).map((lt) => lt.creator_id),
    );
    expect(creatorsOnFerro.size).toBeGreaterThanOrEqual(2);
  });

  it('multiple ads can consume one authorization (healthy, non-incident case)', () => {
    const byManifest = groupBy(corpus.observedAds, (o) => o.manifest_id);
    const multiAdManifests = [...byManifest.values()].filter((v) => v.length >= 2);
    expect(multiAdManifests.length).toBeGreaterThan(0);
  });

  it('near-duplicate creator identities exist for disambiguation', () => {
    const minas = corpus.creators.filter((c) => c.display_name === 'Mina Osei');
    expect(minas.length).toBe(2);
    expect(new Set(minas.map((c) => c.handle)).size).toBe(2);
  });

  it('a handle change and a shared management email fixture exist', () => {
    expect(corpus.creators.some((c) => c.handle === 'foster.builds')).toBe(true);
    const sharedEmailCreators = corpus.creators.filter((c) => c.email === 'roster@northshoretalent.example');
    expect(sharedEmailCreators.length).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Flight arithmetic reconciles
// ---------------------------------------------------------------------------

describe('flight arithmetic reconciles', () => {
  it('clicks <= impressions and conversions <= clicks for every observed ad', () => {
    for (const ad of corpus.observedAds) {
      expect(ad.clicks).toBeLessThanOrEqual(ad.impressions);
      expect(ad.conversions).toBeLessThanOrEqual(ad.clicks);
    }
  });

  it('spend is non-negative and zero only for ads that never delivered', () => {
    for (const ad of corpus.observedAds) {
      expect(ad.spend_usd).toBeGreaterThanOrEqual(0);
      if (ad.spend_usd === 0) {
        expect(ad.first_delivered_at).toBeNull();
      }
    }
  });

  it('CPM/CTR/CPA vary across campaigns rather than being a single constant', () => {
    const withSpend = corpus.observedAds.filter((a) => a.impressions > 0);
    const cpms = withSpend.map((a) => (a.spend_usd / a.impressions) * 1000);
    const uniqueRounded = new Set(cpms.map((c) => Math.round(c)));
    expect(uniqueRounded.size).toBeGreaterThan(5);
  });
});

// ---------------------------------------------------------------------------
// Screening findings arise from content
// ---------------------------------------------------------------------------

describe('screening findings arise from content, never random labels', () => {
  it('every asset flagged features_minor produces a CO_RIGHTS_MISSING finding when screened', () => {
    const minorAssets = corpus.licensedAssets.filter((a) => a.features_minor);
    expect(minorAssets.length).toBeGreaterThan(0);
    for (const a of minorAssets) {
      const result = screenAsset({ caption: a.caption, featuresMinor: a.features_minor, musicSource: a.music_source });
      expect(result.minorFeatured).toBe(true);
      expect(result.findings.some((f) => f.rootCauseCode === 'CO_RIGHTS_MISSING')).toBe(true);
    }
  });

  it('every asset with general_library music produces a MUSIC_RIGHTS_MISSING finding when screened', () => {
    const generalLib = corpus.licensedAssets.filter((a) => a.music_source === 'general_library');
    expect(generalLib.length).toBeGreaterThan(0);
    for (const a of generalLib) {
      const result = screenAsset({ caption: a.caption, featuresMinor: a.features_minor, musicSource: a.music_source });
      expect(result.findings.some((f) => f.rootCauseCode === 'MUSIC_RIGHTS_MISSING')).toBe(true);
    }
  });

  it('an asset with none of the trigger conditions produces zero findings', () => {
    const clean = corpus.licensedAssets.find(
      (a) => !a.features_minor && a.music_source !== 'general_library' && !/cure|clinically proven|guaranteed/i.test(a.caption),
    );
    expect(clean).toBeTruthy();
    const result = screenAsset({ caption: clean!.caption, featuresMinor: clean!.features_minor, musicSource: clean!.music_source });
    expect(result.findings.length).toBe(0);
  });

  it('background CLAIM_UNSUBSTANTIATED incidents only ever cite assets whose caption actually contains a health/earnings claim', () => {
    const claimIncidents = corpus.incidents.filter((i) => i.root_cause_code === 'CLAIM_UNSUBSTANTIATED' || i.root_cause_code === 'DISCLOSURE_INADEQUATE');
    for (const inc of claimIncidents) {
      const finding = corpus.incidentFindings.find((f) => f.incident_id === inc.id);
      expect(finding).toBeTruthy();
      // The handle is embedded in the title by construction (see generate.ts backgroundIncidents).
      const handle = inc.title.split('—').pop()?.trim();
      const creator = corpus.creators.find((c) => c.handle === handle);
      if (!creator) continue;
      const asset = corpus.licensedAssets.find(
        (a) => a.creator_id === creator.id && /cure|clinically proven|guaranteed|melts?|doctor-approved|made \$/i.test(a.caption),
      );
      expect(asset).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// Personas are coherent
// ---------------------------------------------------------------------------

describe('personas are coherent, not Faker soup', () => {
  it('locale, timezone and category cluster sensibly (no en-US creator in a KST-only city timezone etc.)', () => {
    for (const c of corpus.creators) {
      if (c.locale === 'ko-KR') expect(c.timezone).toBe('Asia/Seoul');
      if (c.locale === 'fr-FR') expect(c.timezone).toBe('Europe/Paris');
      if (c.locale === 'vi-VN') expect(c.timezone).toBe('Asia/Ho_Chi_Minh');
    }
  });

  it('includes Unicode display names', () => {
    const hasUnicode = corpus.creators.some((c) => /[^\x00-\x7F]/.test(c.display_name));
    expect(hasUnicode).toBe(true);
  });

  it('every creator email domain-matches a plausible creator-mail or agency pattern', () => {
    for (const c of corpus.creators) {
      expect(c.email).toMatch(/^[^@]+@[a-z0-9.-]+\.[a-z]{2,}$/i);
    }
  });

  it('brands carry legal entities, categories, and (for most) an agency of record', () => {
    for (const b of corpus.brands) {
      expect(b.legal_entity.length).toBeGreaterThan(0);
      expect(b.category.length).toBeGreaterThan(0);
    }
    expect(corpus.destinations.some((d) => d.agency_of_record !== null)).toBe(true);
  });

  it('a transferred-account fixture exists', () => {
    expect(corpus.creators.some((c) => c.handle === 'loftandtable')).toBe(true);
  });

  it('no persona matches a small blocklist of well-known real platform/brand names', () => {
    const blocklist = ['nike', 'apple', 'mrbeast', 'khaby', 'charlidamelio', 'addison rae', 'coca-cola'];
    const haystack = [
      ...corpus.creators.map((c) => `${c.display_name} ${c.handle}`.toLowerCase()),
      ...corpus.brands.map((b) => `${b.name} ${b.legal_entity}`.toLowerCase()),
    ].join(' | ');
    for (const term of blocklist) expect(haystack.includes(term)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Evidence is scenario-specific
// ---------------------------------------------------------------------------

describe('evidence is scenario-specific', () => {
  it('no evidence artifact filename is reused across the corpus', () => {
    const names = corpus.evidenceArtifacts.map((e) => e.filename);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every attestation with an evidence_ref points at a real evidence_artifact id', () => {
    const artifactIds = new Set(corpus.evidenceArtifacts.map((e) => e.id));
    for (const a of corpus.attestations) {
      if (a.evidence_ref) expect(artifactIds.has(a.evidence_ref)).toBe(true);
    }
  });

  it('hero-scenario evidence filenames are distinct even though they share a narrative', () => {
    const heroFiles = corpus.evidenceArtifacts.filter((e) => e.filename.includes('ferro-fitness')).map((e) => e.filename);
    expect(heroFiles.length).toBeGreaterThanOrEqual(3);
    expect(new Set(heroFiles).size).toBe(heroFiles.length);
  });
});

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

describe('demo credentials', () => {
  it('every issued credential carries the unmistakable demo prefix', () => {
    const withCred = corpus.authorizationGrants.filter((a) => a.credentialPlain !== null);
    expect(withCred.length).toBeGreaterThan(20);
    for (const a of withCred) {
      expect(a.credentialPlain!.startsWith(DEMO_CREDENTIAL_PREFIX)).toBe(true);
    }
  });

  it('not every authorization has a credential — method is nullable-credential aware', () => {
    const nonSpark = corpus.authorizationGrants.filter((a) => a.method !== 'spark_code');
    expect(nonSpark.length).toBeGreaterThan(0);
    expect(nonSpark.some((a) => a.credentialPlain === null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Portal identity + workflow — the gap CI actually found: without these, the creator portal
// and the buyer handoff cannot resolve anyone.
// ---------------------------------------------------------------------------

describe('portal identity + workflow', () => {
  it('every creator has a matching creator-role app_user with an IDENTICAL id', () => {
    // w5/lib/creator-data.ts resolves "whose offer is this" by assuming a creator-role
    // app_user.id is seeded EQUAL to the corresponding creator.id — this is the one invariant
    // that makes the whole creator portal resolvable at all.
    const creatorUsersById = new Map(
      corpus.appUsers.filter((u) => u.role === 'creator').map((u) => [u.id, u]),
    );
    expect(creatorUsersById.size).toBe(corpus.creators.length);
    for (const c of corpus.creators) {
      const u = creatorUsersById.get(c.id);
      expect(u).toBeTruthy();
      // NOT `toBe(c.email)`. A portal LOGIN identity is not the creator's CONTACT address: the
      // corpus deliberately contains an agency-shared management address and near-duplicate
      // personas whose derived contact emails collide, and app_user has unique (tenant_id, email).
      // What must hold is that the account is unique, traceable to the creator, and unambiguous.
      expect(u!.email).toContain(c.handle);
      expect(u!.email).toContain(c.id.slice(0, 8));
      expect(u!.display_name).toBe(c.display_name);
      expect(u!.password_hash).toBeNull(); // creators use magic links, never a password
    }
  });

  it('every advertiser_destination has at least one destination_member', () => {
    // lib/auth.ts#isDestinationMember is the control that makes a forwarded handoff link
    // worthless on its own — every destination needs at least one enrolled buyer account.
    const memberDestinationIds = new Set(corpus.destinationMembers.map((m) => m.destination_id));
    for (const d of corpus.destinations) {
      expect(memberDestinationIds.has(d.id)).toBe(true);
    }
    // Every member must resolve to a real buyer-role app_user.
    const buyerIds = new Set(corpus.appUsers.filter((u) => u.role === 'buyer').map((u) => u.id));
    for (const m of corpus.destinationMembers) {
      expect(buyerIds.has(m.user_id)).toBe(true);
    }
  });

  it('seeded magic-link tokens hash to the stored token_hash', () => {
    expect(corpus.magicLinks.length).toBeGreaterThan(0);
    const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
    const creatorLinkHash = sha256Hex(corpus.meta.demoTokens.heroCreatorOfferMagicLink);
    const buyerLinkHash = sha256Hex(corpus.meta.demoTokens.heroBuyerHandoffMagicLink);
    expect(corpus.magicLinks.some((m) => m.purpose === 'creator_offer' && m.token_hash === creatorLinkHash)).toBe(true);
    expect(corpus.magicLinks.some((m) => m.purpose === 'buyer_handoff' && m.token_hash === buyerLinkHash)).toBe(true);
    // The hash must actually be a hash, never the plaintext token itself.
    expect(creatorLinkHash).not.toBe(corpus.meta.demoTokens.heroCreatorOfferMagicLink);
  });

  it('every user_id referenced by a magic_link has a matching app_user — including curated creators', () => {
    // Regression guard: creator-role app_users were once built ONLY from the background creator
    // pool, so the hero magic link (which points at the curated creator Zara) referenced a user
    // id with no app_user row at all — the hero walkthrough was dead on arrival.
    const appUserIds = new Set(corpus.appUsers.map((u) => u.id));
    expect(corpus.magicLinks.length).toBeGreaterThan(0);
    for (const m of corpus.magicLinks) {
      expect(appUserIds.has(m.user_id)).toBe(true);
    }
    // Specifically: the hero creator (curated, not background) must have an app_user.
    const heroCreator = corpus.creators.find((c) => c.handle === 'zara.lindqvist')!;
    expect(heroCreator).toBeTruthy();
    expect(appUserIds.has(heroCreator.id)).toBe(true);
    const heroCreatorLink = corpus.magicLinks.find((m) => m.purpose === 'creator_offer')!;
    expect(heroCreatorLink.user_id).toBe(heroCreator.id);
  });

  it('no seeded magic_link is already consumed or already expired', () => {
    // expires_at is WALL-clock (see generate.ts's walkthroughMagicLinks comment) — compared
    // against real Date.now(), never against DEMO_NOW, which can be arbitrarily far from wall
    // time once the time-travel simulator has moved it.
    const wallNowMs = Date.now();
    for (const m of corpus.magicLinks) {
      expect(m.consumed_at).toBeNull();
      expect(Date.parse(m.expires_at)).toBeGreaterThan(wallNowMs);
    }
  });

  it("magic_link expiry is wall-clock, not derived from demoNow", () => {
    // Regression guard: generate() with a demoNow far in the future or the past must still
    // produce a magic_link that expires within a short wall-clock window from right now — never
    // years away (demoNow-derived) and never already expired (demoNow-in-the-past-derived).
    const future = generate('2030-01-01T00:00:00.000Z', SEED);
    const past = generate('2020-01-01T00:00:00.000Z', SEED);
    const oneDayMs = 24 * 60 * 60 * 1000;
    for (const c of [future, past]) {
      for (const m of c.magicLinks) {
        const untilExpiry = Date.parse(m.expires_at) - Date.now();
        expect(untilExpiry).toBeGreaterThan(0);
        expect(untilExpiry).toBeLessThan(oneDayMs);
      }
    }
  });

  it('the hero creator has a resolvable offer under a real brief', () => {
    const heroCreator = corpus.creators.find((c) => c.handle === 'zara.lindqvist')!;
    const heroOffer = corpus.offers.find((o) => o.creator_id === heroCreator.id);
    expect(heroOffer).toBeTruthy();
    const sourcedPost = corpus.sourcedPosts.find((sp) => sp.id === heroOffer!.sourced_post_id)!;
    expect(sourcedPost).toBeTruthy();
    const brief = corpus.briefs.find((b) => b.id === sourcedPost.brief_id)!;
    expect(brief).toBeTruthy();
    expect(brief.brand_id).toBe(corpus.brands.find((b) => b.name === 'Ferro Fitness')!.id);
  });

  it('offer.duration_days always satisfies the DB check constraint {7, 30, 60, 365}', () => {
    const allowed = new Set([7, 30, 60, 365]);
    expect(corpus.offers.length).toBeGreaterThan(0);
    for (const o of corpus.offers) expect(allowed.has(o.duration_days)).toBe(true);
  });

  it('at least one handoff is issued and at least one is import_verified', () => {
    expect(corpus.handoffs.length).toBeGreaterThan(0);
    expect(corpus.handoffs.some((h) => h.state === 'issued')).toBe(true);
    expect(corpus.handoffs.some((h) => h.state === 'import_verified')).toBe(true);
  });

  it('every handoff references a real license_term and destination', () => {
    const licenseTermIds = new Set(corpus.licenseTerms.map((lt) => lt.id));
    const destinationIds = new Set(corpus.destinations.map((d) => d.id));
    for (const h of corpus.handoffs) {
      expect(licenseTermIds.has(h.license_term_id)).toBe(true);
      expect(destinationIds.has(h.destination_id)).toBe(true);
    }
  });

  it('the shortlist is reachable and carries no credential-shaped column', () => {
    expect(corpus.shortlists.length).toBeGreaterThan(0);
    const shortlist = corpus.shortlists[0];
    const items = corpus.shortlistItems.filter((i) => i.shortlist_id === shortlist.id);
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(5); // "one page, five ads"
    const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
    expect(shortlist.token_hash).toBe(sha256Hex(corpus.meta.demoTokens.heroShortlistToken));
  });
});

// ---------------------------------------------------------------------------
// Incident scope + finding uniqueness — the two remaining Postgres-load blockers.
// ---------------------------------------------------------------------------

describe('incident governed-subject scope (db/migrations/0005_incident_scope.sql)', () => {
  const GOVERNED_SUBJECT_BY_ROOT_CAUSE: Record<string, string> = {
    LICENSE_TERM_ENDED: 'licensed_asset',
    LICENSE_NOT_YET_STARTED: 'licensed_asset',
    LICENSE_TERMINATED: 'licensed_asset',
    STOP_PROOF_MISSING: 'licensed_asset',
    RENEWAL_GAP: 'licensed_asset',
    AUTHORIZATION_WINDOW_CONFLICT: 'authorization',
    AUTHORIZATION_REVOKED: 'authorization',
    EVIDENCE_STALE_FOR_ACTIVE_FLIGHT: 'authorization',
    WRONG_ACCOUNT_REDEMPTION: 'destination',
    DESTINATION_MISMATCH: 'destination',
    ASSET_LINEAGE_MISMATCH: 'creative_version',
    EDIT_OUTSIDE_SCOPE: 'creative_version',
  };

  it('every seeded incident has both governed_subject_type and governed_subject_id set', () => {
    expect(corpus.incidents.length).toBeGreaterThan(0);
    for (const inc of corpus.incidents) {
      expect(inc.governed_subject_type).toBeTruthy();
      expect(inc.governed_subject_id).toBeTruthy();
    }
  });

  it('governed_subject_type matches lib/engine/correlate.ts#scopeFor() for every root cause this corpus actually uses', () => {
    for (const inc of corpus.incidents) {
      const expected = GOVERNED_SUBJECT_BY_ROOT_CAUSE[inc.root_cause_code];
      if (!expected) continue; // a root cause outside this seed corpus's coverage — not asserted here
      expect(inc.governed_subject_type).toBe(expected);
    }
  });

  it('licence-expiry / stop-proof / renewal-gap incidents govern the licensed_asset, using its real id', () => {
    const assetIds = new Set(corpus.licensedAssets.map((a) => a.id));
    const relevant = corpus.incidents.filter((i) =>
      ['LICENSE_TERM_ENDED', 'RENEWAL_GAP'].includes(i.root_cause_code),
    );
    expect(relevant.length).toBeGreaterThan(0);
    for (const inc of relevant) {
      expect(inc.governed_subject_type).toBe('licensed_asset');
      expect(assetIds.has(inc.governed_subject_id)).toBe(true);
    }
  });

  it('authorization conflict/revoked incidents govern the authorization, using its real id', () => {
    const authIds = new Set(corpus.authorizationGrants.map((a) => a.id));
    const relevant = corpus.incidents.filter((i) =>
      ['AUTHORIZATION_WINDOW_CONFLICT', 'AUTHORIZATION_REVOKED'].includes(i.root_cause_code),
    );
    expect(relevant.length).toBeGreaterThan(0);
    for (const inc of relevant) {
      expect(inc.governed_subject_type).toBe('authorization');
      expect(authIds.has(inc.governed_subject_id)).toBe(true);
    }
  });

  it('wrong-account redemption incidents govern the destination, using its real id', () => {
    const destIds = new Set(corpus.destinations.map((d) => d.id));
    const relevant = corpus.incidents.filter((i) => i.root_cause_code === 'WRONG_ACCOUNT_REDEMPTION');
    expect(relevant.length).toBeGreaterThan(0);
    for (const inc of relevant) {
      expect(inc.governed_subject_type).toBe('destination');
      expect(destIds.has(inc.governed_subject_id)).toBe(true);
    }
  });

  it('the handoff credential blocker can actually find the hero SEV-0 by (governed_subject_type, governed_subject_id)', () => {
    // Simulates lib/handoff-data.ts#loadBlockingIncidentSeverities' lookup shape — proves an open
    // SEV-0 is discoverable by licensed_asset id, not just by a payload substring match.
    const heroAsset = corpus.licensedAssets.find((a) => a.platform_url.includes('zara.lindqvist'))!;
    const found = corpus.incidents.filter(
      (i) => i.governed_subject_type === 'licensed_asset' && i.governed_subject_id === heroAsset.id,
    );
    expect(found.length).toBeGreaterThan(0);
  });
});

describe('incident_finding detector_id uniqueness (unique(incident_id, detector_id))', () => {
  it('no incident has two findings sharing the same detector_id', () => {
    const byIncident = groupBy(corpus.incidentFindings, (f) => f.incident_id);
    expect(byIncident.size).toBeGreaterThan(0);
    for (const [incidentId, findings] of byIncident) {
      const detectorIds = findings.map((f) => f.detector_id);
      expect(new Set(detectorIds).size, `incident ${incidentId} has duplicate detector_ids: ${detectorIds.join(', ')}`).toBe(detectorIds.length);
    }
  });

  it("the hero's two duplicate-ad findings use genuinely distinct, real engine predicate names", () => {
    const dup = corpus.incidents.find((i) => i.root_cause_code === 'LICENSE_TERM_ENDED')!;
    const findings = corpus.incidentFindings.filter((f) => f.incident_id === dup.id);
    expect(findings.length).toBe(2);
    const detectorIds = findings.map((f) => f.detector_id).sort();
    expect(detectorIds).toEqual(['consuming_ads_provably_stopped', 'delivery_within_licence_window']);
  });

  it('detector_id values are identifier-shaped, not free-text sentences', () => {
    // Two real conventions coexist by design: coverage-graph predicates from lib/engine/
    // coverage.ts (snake_case, e.g. delivery_within_licence_window) and this seed's own
    // content-screening detectors (kebab-case, e.g. content-scan-health-claims) — both are
    // identifiers, neither is a sentence.
    for (const f of corpus.incidentFindings) {
      expect(f.detector_id).toMatch(/^[a-z][a-z0-9_-]*$/);
    }
  });
});

// ---------------------------------------------------------------------------
// Healthy deals actually evaluate as covered — through the REAL engine.
//
// This is the test that would have caught the security-review finding: generate.ts wrote only
// the creator's authorization.window_end attestation, omitting window_start entirely and buyer
// corroboration completely, so the authorization edge could never be `satisfied` for ANY seeded
// deal — the corpus's headline "~70-80% clear" property was fiction no matter how healthy a deal
// looked from the outside, because nothing could ever prove out as covered.
// ---------------------------------------------------------------------------

describe('healthy deals evaluate to covered through the real evaluateCoverage()', () => {
  const asOf = DEMO_NOW as DemoInstant;

  it('the curated healthy-reference deal (deliberately clean, no unproven-by-design controls) evaluates to verdict === "covered"', () => {
    const input = buildEvaluationInputForDeal(corpus, 'nadia.builds');
    const graph = evaluateCoverage(input, asOf);
    const authEdge = graph.edges.find((e) => e.predicate === 'delivery_within_authorization_window')!;
    expect(authEdge.state).toBe('satisfied');
    expect(graph.verdict).toBe('covered');
  });

  it('the healthy-reference deal has four attestations: both claim keys, both parties, mutually agreeing', () => {
    const creator = corpus.creators.find((c) => c.handle === 'nadia.builds')!;
    const auth = corpus.authorizationGrants.find(
      (a) => a.license_term_id === corpus.licenseTerms.find((lt) => lt.creator_id === creator.id)!.id,
    )!;
    const relevant = corpus.attestations.filter((a) => a.subject_type === 'authorization' && a.subject_id === auth.id);
    expect(relevant.length).toBe(4);
    const byKeyParty = new Map(relevant.map((a) => [`${a.claim_key}:${a.attesting_party}`, a]));
    for (const claimKey of ['authorization.window_start', 'authorization.window_end']) {
      const c = byKeyParty.get(`${claimKey}:creator`)!;
      const b = byKeyParty.get(`${claimKey}:buyer`)!;
      expect(c).toBeTruthy();
      expect(b).toBeTruthy();
      expect(c.normalized_value).toBe(b.normalized_value);
    }
  });

  it('every background "delivered" (currently active) deal has both claim keys corroborated by both parties, fresh', () => {
    // Broader regression guard beyond the one curated fixture: EVERY currently-live background
    // deal must carry the full four-attestation set, or the fix only worked for the one fixture.
    //
    // Explicitly excludes the curated NARRATIVE creators (except the healthy-reference one,
    // nadia.builds, which is deliberately clean and belongs in this check). Some of them are
    // marked 'delivered' in dealStageByAssetId while being deliberately NOT healthy — sev0c
    // (dmitri.builds) is "delivered" because it genuinely is still delivering, but the whole
    // point of that scenario is that its authorization was revoked with only a creator
    // authorization.revoked attestation and a buyer flight.is_delivering attestation; it was
    // never supposed to carry a corroborated window_start/window_end pair, and adding one would
    // make a deliberately-broken deal read as falsely proven. This is a curated-story exclusion,
    // not a generator gap — see the "the other two curated SEV-0 incidents" describe block for
    // sev0c's own, correct assertions.
    const CURATED_EXCEPTIONS = new Set(['zara.lindqvist', 'marisol.fenwick', 'dmitri.builds', 'petra.trains', 'owen.cooks']);
    const deliveredAssetIds = Object.entries(corpus.meta.dealStageByAssetId)
      .filter(([, stage]) => stage === 'delivered')
      .map(([id]) => id)
      .filter((assetId) => {
        const asset = corpus.licensedAssets.find((a) => a.id === assetId);
        const creator = asset && corpus.creators.find((c) => c.id === asset.creator_id);
        return !creator || !CURATED_EXCEPTIONS.has(creator.handle);
      });
    expect(deliveredAssetIds.length).toBeGreaterThan(0);
    const nowMs = Date.parse(DEMO_NOW);
    let checked = 0;
    for (const assetId of deliveredAssetIds) {
      const licenseTerm = corpus.licenseTerms.find((lt) => lt.licensed_asset_id === assetId);
      const auth = licenseTerm && corpus.authorizationGrants.find((a) => a.license_term_id === licenseTerm.id);
      if (!auth) continue; // shouldn't happen for a 'delivered' deal, but fail safe rather than crash
      const relevant = corpus.attestations.filter((a) => a.subject_type === 'authorization' && a.subject_id === auth.id);
      const byKeyParty = new Map(relevant.map((a) => [`${a.claim_key}:${a.attesting_party}`, a]));
      for (const claimKey of ['authorization.window_start', 'authorization.window_end']) {
        const c = byKeyParty.get(`${claimKey}:creator`)!;
        const b = byKeyParty.get(`${claimKey}:buyer`)!;
        expect(c, `missing creator ${claimKey} for asset ${assetId}`).toBeTruthy();
        expect(b, `missing buyer ${claimKey} for asset ${assetId}`).toBeTruthy();
        expect(c.normalized_value).toBe(b.normalized_value);
        // Fresh relative to demoNow — well inside the 30-day default SLA (lib/contract/attestation.ts).
        expect(nowMs - Date.parse(c.observed_at)).toBeLessThan(30 * 24 * 3_600_000);
        expect(nowMs - Date.parse(b.observed_at)).toBeLessThan(30 * 24 * 3_600_000);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('the attested authorization window matches the licence window exactly, so a healthy in-window delivery is never `deliveredOutside`', () => {
    const input = buildEvaluationInputForDeal(corpus, 'nadia.builds');
    const licence = resolveWindow({
      start: input.licenseTermVersion.windowStart, end: input.licenseTermVersion.windowEnd,
      endInclusive: input.licenseTermVersion.endInclusive, timezone: input.licenseTermVersion.controllingTimezone,
    });
    const endAtt = input.attestations.find((a) => a.claimKey === 'authorization.window_end' && a.attestingParty === 'creator')!;
    const startAtt = input.attestations.find((a) => a.claimKey === 'authorization.window_start' && a.attestingParty === 'creator')!;
    expect(Date.parse(String(startAtt.normalizedValue))).toBe(licence.startMs);
    expect(Date.parse(String(endAtt.normalizedValue)) + 1).toBe(licence.endExclusiveMs);
  });
});

// ---------------------------------------------------------------------------
// Reset hygiene — evaluation_job / outbox_event must not survive a clear.
//
// There is no live Postgres in this sandbox to seed and re-seed against, so this is a STATIC
// regression guard: it reads insert.ts's own source and asserts the fix is textually present, in
// the right order. It cannot substitute for actually running a reset against a real database, but
// it fails loudly the moment someone deletes or reorders these two lines.
// ---------------------------------------------------------------------------

describe('reset clears stale evaluation-queue rows (evaluation_job, outbox_event)', () => {
  const insertSrc = readFileSync(
    fileURLToPath(new URL('../../lib/seed/insert.ts', import.meta.url)),
    'utf8',
  );

  it('clearTenantData deletes both tables, tenant-scoped', () => {
    expect(insertSrc).toMatch(/delete from evaluation_job where tenant_id = \$\{tenantId\}/);
    expect(insertSrc).toMatch(/delete from outbox_event where tenant_id = \$\{tenantId\}/);
  });

  it('evaluation_job (the child, event_id -> outbox_event) is deleted BEFORE outbox_event (the parent)', () => {
    const evalIdx = insertSrc.indexOf('delete from evaluation_job');
    const outboxIdx = insertSrc.indexOf('delete from outbox_event');
    expect(evalIdx).toBeGreaterThan(-1);
    expect(outboxIdx).toBeGreaterThan(-1);
    expect(evalIdx).toBeLessThan(outboxIdx);
  });

  it('both deletes live inside clearTenantData(), not somewhere disconnected from the reset transaction', () => {
    const fnStart = insertSrc.indexOf('async function clearTenantData');
    const fnEnd = insertSrc.indexOf('\n}', fnStart);
    expect(fnStart).toBeGreaterThan(-1);
    const body = insertSrc.slice(fnStart, fnEnd);
    expect(body).toContain('delete from evaluation_job');
    expect(body).toContain('delete from outbox_event');
  });

  it('insert.ts asserts post-insert that no stale evaluation_job/outbox_event rows remain for the tenant', () => {
    expect(insertSrc).toContain('assertSeedIntegrity');
    expect(insertSrc).toMatch(/from evaluation_job where tenant_id = \$\{tenantId\}\) \+/);
  });
});

// ---------------------------------------------------------------------------
// The hero scenario, precisely
// ---------------------------------------------------------------------------

describe('hero scenario', () => {
  const findAsset = () => corpus.licensedAssets.find((a) => a.platform_url.includes('zara.lindqvist'))!;

  it('creator grants exactly 30 days', () => {
    const asset = findAsset();
    const lt = corpus.licenseTerms.find((l) => l.licensed_asset_id === asset.id)!;
    const v1 = corpus.licenseTermVersions.find((v) => v.license_term_id === lt.id && v.version_no === 1)!;
    const resolved = resolveWindow({ start: v1.window_start, end: v1.window_end, endInclusive: true, timezone: v1.controlling_timezone });
    const days = Math.round((resolved.endExclusiveMs - resolved.startMs) / 86_400_000);
    expect(days).toBe(30);
  });

  it('buyer observes only 7 days, producing a genuine value conflict on authorization.window_end', () => {
    const asset = findAsset();
    const authGrant = corpus.authorizationGrants.find((a) => a.license_term_id === corpus.licenseTerms.find((l) => l.licensed_asset_id === asset.id)!.id)!;
    const claims = corpus.attestations.filter((a) => a.subject_id === authGrant.id && a.claim_key === 'authorization.window_end');
    expect(claims.length).toBeGreaterThanOrEqual(2);
    const creatorClaim = claims.find((c) => c.attesting_party === 'creator')!;
    const wrongBuyerClaim = claims.find((c) => c.attesting_party === 'buyer' && c.supersedes_id === null)!;
    expect(creatorClaim.normalized_value).not.toBe(wrongBuyerClaim.normalized_value);

    // Feed straight into the frozen contract's own assess() to prove it actually renders "conflicting".
    const asOf = (wrongBuyerClaim.observed_at as string) as DemoInstant;
    const attestations: Attestation[] = [creatorClaim, wrongBuyerClaim].map((a) => ({
      id: a.id, tenantId: a.tenant_id, subjectType: a.subject_type, subjectId: a.subject_id,
      claimKey: a.claim_key as ClaimKey, normalizedValue: a.normalized_value, attestingParty: a.attesting_party,
      attestorId: a.attestor_id, recordedByActorId: a.recorded_by_actor_id, method: a.method,
      evidenceRef: a.evidence_ref, observedAt: a.observed_at, recordedAt: a.recorded_at,
      supersedesId: a.supersedes_id, revokedAt: a.revoked_at,
    }));
    const assessed = assess('authorization.window_end', attestations, asOf);
    expect(assessed.agreement).toBe('conflict');
    expect(presentationLabel(assessed)).toBe('conflicting');
    expect(isProven(assessed)).toBe(false);
  });

  it('the window-conflict incident is SEV-1, resolved', () => {
    const inc = corpus.incidents.find((i) => i.root_cause_code === 'AUTHORIZATION_WINDOW_CONFLICT')!;
    expect(inc).toBeTruthy();
    expect(inc.severity).toBe('SEV_1');
    expect(inc.state).toBe('resolved');
  });

  it('the corrected authorization supersedes the wrong one and now agrees', () => {
    const asset = findAsset();
    const authGrant = corpus.authorizationGrants.find((a) => a.license_term_id === corpus.licenseTerms.find((l) => l.licensed_asset_id === asset.id)!.id)!;
    const correctedClaim = corpus.attestations.find(
      (a) => a.subject_id === authGrant.id && a.claim_key === 'authorization.window_end' && a.attesting_party === 'buyer' && a.supersedes_id !== null,
    )!;
    const creatorClaim = corpus.attestations.find((a) => a.subject_id === authGrant.id && a.claim_key === 'authorization.window_end' && a.attesting_party === 'creator')!;
    expect(correctedClaim.normalized_value).toBe(creatorClaim.normalized_value);
  });

  it('exactly ONE incident enumerates both duplicate ads across two campaigns, deduped by the licence-term boundary (not the ad ids)', () => {
    const dupIncidents = corpus.incidents.filter((i) => i.root_cause_code === 'LICENSE_TERM_ENDED');
    expect(dupIncidents.length).toBe(1);
    const findings = corpus.incidentFindings.filter((f) => f.incident_id === dupIncidents[0].id);
    expect(findings.length).toBe(2);
    const campaignIds = new Set(findings.map((f) => (f.payload as Record<string, unknown>).campaignId));
    expect(campaignIds.size).toBe(2); // two DIFFERENT campaigns

    // Prove the dedupe rule directly: two findings with different ad ids but the SAME
    // fingerprint tuple (rootCause + governedSubjectId + obligationInstanceId + remediationScope)
    // collapse to one incident — this is what actually enforces "not the ad ids".
    const base = { fingerprintVersion: FINGERPRINT_VERSION, tenantId: DEMO_TENANT_ID, rootCauseCode: 'LICENSE_TERM_ENDED' as const, governedSubjectType: 'licensed_asset' as const, governedSubjectId: 'asset-x', obligationType: 'license_term' as const, obligationInstanceId: 'oblig-x', remediationScopeType: 'license_term' as const, remediationScopeId: 'term-x' };
    expect(fingerprint(base)).toBe(fingerprint(base)); // ad id is not even a field — same input, same hash
  });

  it('the duplicate-ads incident is SEV-0 with an exposure predicate, resolved by proof of deletion', () => {
    const inc = corpus.incidents.find((i) => i.root_cause_code === 'LICENSE_TERM_ENDED')!;
    expect(inc.severity).toBe('SEV_0');
    expect(inc.exposure_predicates).toContain('delivery_observed_after_boundary');
    expect(inc.state).toBe('resolved');
    const winddown = corpus.winddownTasks.find((w) => w.license_term_id === corpus.licenseTerms.find((l) => l.licensed_asset_id === findAsset().id)!.id);
    expect(winddown?.closed_at).not.toBeNull();
    expect(winddown?.proof_artifact_id).not.toBeNull();
  });

  it('both duplicate ads are shown deleted, and lane projection puts the resolved incident nowhere ("resolved" is null)', () => {
    const inc = corpus.incidents.find((i) => i.root_cause_code === 'LICENSE_TERM_ENDED')!;
    const ads = corpus.observedAds.filter((a) => a.tenant_id === DEMO_TENANT_ID && corpus.creativeVersions.some((cv) => cv.id === a.creative_version_id && cv.licensed_asset_id === findAsset().id));
    expect(ads.length).toBe(2);
    for (const ad of ads) expect(ad.status).toBe('deleted');
    expect(laneOf(forLane(inc), DEMO_NOW)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The other two SEV-0s
// ---------------------------------------------------------------------------

describe('the other two curated SEV-0 incidents', () => {
  it('wrong-account redemption is structurally derived from the observed ad account not being in the destination list', () => {
    const inc = corpus.incidents.find((i) => i.root_cause_code === 'WRONG_ACCOUNT_REDEMPTION')!;
    expect(inc.severity).toBe('SEV_0');
    expect(inc.exposure_predicates).toContain('confirmed_wrong_account_redemption');
    const finding = corpus.incidentFindings.find((f) => f.incident_id === inc.id)!;
    const payload = finding.payload as { authorizedAdAccountIds: string[]; observedAdAccountId: string };
    expect(payload.authorizedAdAccountIds.includes(payload.observedAdAccountId)).toBe(false);
    expect(inc.state).toBe('resolved');
  });

  it('revoked-but-still-delivering is left OPEN, populating the stop_now lane', () => {
    const inc = corpus.incidents.find((i) => i.root_cause_code === 'AUTHORIZATION_REVOKED')!;
    expect(inc.severity).toBe('SEV_0');
    expect(inc.exposure_predicates).toContain('buyer_reports_active_delivery');
    expect(inc.resolved_at).toBeNull();
    expect(laneOf(forLane(inc), DEMO_NOW)).toBe('stop_now');
  });

  it('SEV-0 can never be suppressed away, per the frozen contract', () => {
    // The contract's own guarantee (lib/contract/incident.ts#laneOf) is that an ACTIVE SEV-0
    // ignores suppression — its own seam-guard test constructs this with state: 'new'. It is NOT
    // a guarantee that a RESOLVED SEV-0 (the hero's duplicate-ads incident, closed by proof of
    // deletion) keeps showing in stop_now: `laneOf`'s very first switch case returns null for
    // state === 'resolved', before severity is even consulted — a genuinely closed incident is
    // supposed to disappear from the lane, suppression or not. Testing every SEV-0 regardless of
    // state was the bug; the property only holds for incidents that are still open.
    const openSev0 = corpus.incidents.filter((i) => i.severity === 'SEV_0' && i.state !== 'resolved');
    expect(openSev0.length).toBeGreaterThan(0);
    for (const inc of openSev0) {
      const withSuppression = { ...inc, suppressed_until: '2099-01-01T00:00:00.000Z' as string };
      expect(laneOf(forLane(withSuppression), DEMO_NOW)).toBe('stop_now');
    }
  });

  it('a RESOLVED SEV-0 correctly shows no lane at all — resolution, not suppression, is why it is gone', () => {
    const resolvedSev0 = corpus.incidents.filter((i) => i.severity === 'SEV_0' && i.state === 'resolved');
    expect(resolvedSev0.length).toBeGreaterThan(0);
    for (const inc of resolvedSev0) {
      expect(laneOf(forLane(inc), DEMO_NOW)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// jsonb never double-encoded
// ---------------------------------------------------------------------------

describe('jsonb handling in the seed pipeline', () => {
  it('every jsonb-destined value survives jsonbParam() + a single JSON.parse as a real object', () => {
    for (const c of corpus.compiledControls.slice(0, 25)) {
      const bound = jsonbParam(c.constraint_json);
      const parsedByPostgres = JSON.parse(bound); // simulates what Postgres does to the text param
      expect(readJsonb(parsedByPostgres, 'test')).toEqual(c.constraint_json);
    }
    for (const a of corpus.attestations.slice(0, 25)) {
      const bound = jsonbParam(a.normalized_value);
      const parsedByPostgres = JSON.parse(bound);
      expect(readJsonb(parsedByPostgres, 'test')).toEqual(a.normalized_value ?? null);
    }
  });
});

// ---------------------------------------------------------------------------
// SCENARIO_MANIFEST completeness
// ---------------------------------------------------------------------------

describe('SCENARIO_MANIFEST', () => {
  it('documents the hero incidents and the persona fixtures', () => {
    const manifest = buildScenarioManifest(DEMO_NOW, SEED, corpus.brands, corpus.destinations);
    expect(manifest.length).toBeGreaterThan(10);
    const heroDup = corpus.incidents.find((i) => i.root_cause_code === 'LICENSE_TERM_ENDED')!;
    expect(manifest.some((m) => m.id === heroDup.id)).toBe(true);
    expect(manifest.some((m) => m.entity === 'creator' && m.note.toLowerCase().includes('near-duplicate'))).toBe(true);
  });

  it('buildCurated is itself deterministic given the same demoNow/brands/destinations', () => {
    const a = buildCurated(DEMO_NOW, DEMO_TENANT_ID, corpus.brands, corpus.destinations);
    const b = buildCurated(DEMO_NOW, DEMO_TENANT_ID, corpus.brands, corpus.destinations);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

// ---------------------------------------------------------------------------
// RNG distribution helpers (unit-level, independent of generate())
// ---------------------------------------------------------------------------

describe('rng distribution helpers', () => {
  it('zeroInflated returns 0 with roughly the requested probability', () => {
    const rng = mulberry32(7);
    let zeros = 0;
    const N = 5000;
    for (let i = 0; i < N; i++) {
      if (zeroInflated(rng, 0.4, () => 1) === 0) zeros++;
    }
    expect(zeros / N).toBeGreaterThan(0.34);
    expect(zeros / N).toBeLessThan(0.46);
  });

  it('lognormal is always positive and right-skewed (mean > median)', () => {
    const rng = mulberry32(11);
    const draws = Array.from({ length: 2000 }, () => lognormal(rng, 0, 0.6));
    expect(draws.every((d) => d > 0)).toBe(true);
    const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
    const sorted = draws.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    expect(mean).toBeGreaterThan(median);
  });

  it('jitter is symmetric around zero', () => {
    const rng = mulberry32(3);
    const draws = Array.from({ length: 4000 }, () => jitter(rng, 10));
    const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
    expect(Math.abs(mean)).toBeLessThan(0.6);
  });

  it('gaussian draws cluster near 0 with unit-ish spread', () => {
    const rng = mulberry32(5);
    const draws = Array.from({ length: 4000 }, () => gaussian(rng));
    const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
    const variance = draws.reduce((a, b) => a + (b - mean) ** 2, 0) / draws.length;
    expect(Math.abs(mean)).toBeLessThan(0.15);
    expect(variance).toBeGreaterThan(0.7);
    expect(variance).toBeLessThan(1.3);
  });

  it('uuidFrom produces contract-valid uuids deterministically', () => {
    const rng = mulberry32(99);
    const id = uuidFrom(rng);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * `laneOf()` (lib/contract/incident.ts — FROZEN) takes the contract's own camelCase
 * `Pick<Incident, 'severity'|'state'|'runbookDeadline'|'suppressedUntil'|'safeThrough'>`, but
 * every incident row this suite works with is an `IncidentRow` from lib/seed/types.ts, which is
 * snake_case to match the DB columns directly. This adapter is the ONLY thing that bridges them —
 * never widen laneOf's own parameter type to accept snake_case instead.
 */
function forLane(i: Pick<IncidentRow, 'severity' | 'state' | 'runbook_deadline' | 'suppressed_until' | 'safe_through'>) {
  return {
    severity: i.severity,
    state: i.state,
    runbookDeadline: i.runbook_deadline,
    suppressedUntil: i.suppressed_until,
    safeThrough: i.safe_through,
  };
}

/**
 * Maps a seeded deal (found by its creator's handle) into the real engine's `EvaluationInput`
 * shape, so a test can run it through the ACTUAL `evaluateCoverage()` rather than re-implementing
 * (and potentially re-getting-wrong) the engine's own rules. Assumes the deal reached 'imported'+
 * (has an authorization_grant, an observed_ad, and a creative_version) — throws with a clear
 * message otherwise, since that itself would mean the fixture this is called on regressed.
 */
function buildEvaluationInputForDeal(c: SeedCorpus, creatorHandle: string): EvaluationInput {
  const creator = c.creators.find((cr) => cr.handle === creatorHandle);
  if (!creator) throw new Error(`buildEvaluationInputForDeal: no creator with handle ${creatorHandle}`);
  const asset = c.licensedAssets.find((a) => a.creator_id === creator.id);
  if (!asset) throw new Error(`buildEvaluationInputForDeal: no licensed_asset for ${creatorHandle}`);
  const licenseTerm = c.licenseTerms.find((lt) => lt.licensed_asset_id === asset.id);
  if (!licenseTerm) throw new Error(`buildEvaluationInputForDeal: no license_term for ${creatorHandle}`);
  const ltv = c.licenseTermVersions
    .filter((v) => v.license_term_id === licenseTerm.id)
    .sort((a, b) => b.version_no - a.version_no)[0];
  if (!ltv) throw new Error(`buildEvaluationInputForDeal: no license_term_version for ${creatorHandle}`);
  const auth = c.authorizationGrants.find((a) => a.license_term_id === licenseTerm.id);
  if (!auth) throw new Error(`buildEvaluationInputForDeal: no authorization_grant for ${creatorHandle}`);
  const destination = c.destinations.find((d) => d.id === licenseTerm.destination_id)!;
  const observedAd = c.observedAds.find(
    (a) => c.creativeVersions.some((cv) => cv.id === a.creative_version_id && cv.licensed_asset_id === asset.id),
  );
  if (!observedAd) throw new Error(`buildEvaluationInputForDeal: no observed_ad for ${creatorHandle}`);
  const creativeVersion = c.creativeVersions.find((cv) => cv.id === observedAd.creative_version_id)!;

  const creatorAccepted = c.acceptanceRecords.some((r) => r.license_term_version_id === ltv.id && r.party === 'creator');
  const buyerAccepted = c.acceptanceRecords.some((r) => r.license_term_version_id === ltv.id && r.party === 'buyer');
  const creatorHash = c.acceptanceRecords.find((r) => r.license_term_version_id === ltv.id && r.party === 'creator')?.content_hash ?? null;
  const buyerHash = c.acceptanceRecords.find((r) => r.license_term_version_id === ltv.id && r.party === 'buyer')?.content_hash ?? null;

  const clauseTextByVersionId = new Map(c.clauses.map((cl) => [cl.clause_version_id, cl] as const));
  const compiledControls: CompiledControl[] = c.compiledControls
    .filter((cc) => cc.license_term_version_id === ltv.id)
    .map((cc) => ({
      obligationInstanceId: cc.obligation_instance_id,
      licenseTermId: licenseTerm.id,
      constraint: cc.constraint_json as CompiledControl['constraint'],
      sourceClauseVersionId: cc.source_clause_version_id,
      sourceClauseNumber: clauseTextByVersionId.get(cc.source_clause_version_id)?.clause_number ?? '',
    }));

  const attestations: Attestation[] = c.attestations
    .filter((a) => a.subject_type === 'authorization' && a.subject_id === auth.id)
    .map((a) => ({
      id: a.id, tenantId: a.tenant_id, subjectType: a.subject_type, subjectId: a.subject_id,
      claimKey: a.claim_key as Attestation['claimKey'], normalizedValue: a.normalized_value,
      attestingParty: a.attesting_party, attestorId: a.attestor_id, recordedByActorId: a.recorded_by_actor_id,
      method: a.method, evidenceRef: a.evidence_ref, observedAt: a.observed_at, recordedAt: a.recorded_at,
      supersedesId: a.supersedes_id, revokedAt: a.revoked_at,
    }));

  return {
    tenantId: c.tenant.id,
    licensedAssetId: asset.id,
    licensedAssetLabel: `${creator.handle} — "${asset.caption.slice(0, 40)}"`,
    licenseTermVersion: {
      id: ltv.id, licenseTermId: licenseTerm.id, startTrigger: ltv.start_trigger,
      windowStart: ltv.window_start, windowEnd: ltv.window_end, endInclusive: ltv.end_inclusive,
      controllingTimezone: ltv.controlling_timezone, contractTerminatedAt: ltv.contract_terminated_at,
      acceptedByCreator: creatorAccepted, acceptedByBuyer: buyerAccepted,
      acceptanceHashCreator: creatorHash, acceptanceHashBuyer: buyerHash,
    },
    compiledControls,
    authorization: { id: auth.id, method: auth.method, platformRevokedAt: auth.platform_revoked_at },
    destination: {
      id: destination.id, legalEntity: destination.legal_entity, businessCenterId: destination.business_center_id,
      adAccountIds: destination.ad_account_ids,
    },
    observedAd: {
      adAccountId: observedAd.ad_account_id, campaignId: observedAd.campaign_id,
      adGroupId: observedAd.ad_group_id, adId: observedAd.ad_id,
      id: observedAd.id, status: observedAd.status,
      firstDeliveredAt: observedAd.first_delivered_at, lastDeliveredAt: observedAd.last_delivered_at,
      spendUsd: observedAd.spend_usd, creativeVersionId: creativeVersion.id,
      creativeDerivesFromAssetId: creativeVersion.licensed_asset_id, creativeEdits: creativeVersion.edits as EvaluationInput['observedAd']['creativeEdits'],
      geo: [],
    },
    attestations,
    windDown: null,
  };
}

function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const arr = m.get(k);
    if (arr) arr.push(item);
    else m.set(k, [item]);
  }
  return m;
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  return denom === 0 ? 0 : num / denom;
}

describe('portal identities are unique even where contact addresses are shared', () => {
  it('no two app_users share an email, despite the shared-management-email fixture', () => {
    // `app_user` has `unique (tenant_id, email)`. Two creators deliberately share a management
    // address, which is a real agency pattern — so the LOGIN identity has to be distinct from the
    // CONTACT address. Seeding fell over on exactly this.
    const emails = corpus.appUsers.map((u) => u.email);
    expect(new Set(emails).size).toBe(emails.length);
  });

  it('the shared management contact address still exists on the creators themselves', () => {
    const shared = corpus.creators.filter((c) => c.email === 'roster@northshoretalent.example');
    expect(shared.length).toBe(2);
  });
});
