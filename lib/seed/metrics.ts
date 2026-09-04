/**
 * Post performance simulation: correlated metric components + an irregular observation time
 * series, matching the statistical contract in the task brief.
 */
import type { RNG } from './rng';
import { chance, clamp, int, jitter, lognormal, sample, uniform, zeroInflated } from './rng';
import type { PostMetricSnapshotRow } from './types';

export interface MetricSimInput {
  rng: RNG;
  licensedAssetId: string;
  followers: number;
  baselineEr: number;
  postedAtMs: number;
  demoNowMs: number;
}

export interface MetricSimResult {
  finalViews: number;
  finalLikes: number;
  finalComments: number;
  finalShares: number;
  finalSaves: number;
  snapshots: PostMetricSnapshotRow[];
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Engagement rate as a function of reach: larger reach -> lower % engagement, with noise. */
function engagementRateAt(rng: RNG, baselineEr: number, views: number): number {
  const reachDamping = 1 / (1 + Math.log10(Math.max(10, views)) / 6);
  const noisy = baselineEr * reachDamping * lognormal(rng, 0, 0.28); // multiplicative noise: genuine exceptions
  return clamp(noisy, 0.0005, 0.35);
}

/** Saturating growth curve towards `final`, fast early then plateauing — with occasional resurfacing. */
function viewsAtFraction(rng: RNG, final: number, ageFraction: number, resurface: boolean): number {
  const tau = 0.12; // most growth happens in the first ~12% of the observed span
  let v = final * (1 - Math.exp(-ageFraction / tau));
  if (resurface && ageFraction > 0.55 && chance(rng, 0.5)) {
    v *= 1 + uniform(rng, 0.03, 0.18); // a resurfacing bump, never shrinking prior cumulative views
  }
  return v;
}

export function simulateMetrics(input: MetricSimInput): MetricSimResult {
  const { rng, licensedAssetId, followers, baselineEr, postedAtMs, demoNowMs } = input;
  const ageMs = Math.max(HOUR_MS, demoNowMs - postedAtMs);
  const ageDays = ageMs / DAY_MS;

  // Followers INFLUENCE but do not DETERMINE views: lognormal noise around a followers-scaled mean.
  const reachFactor = lognormal(rng, 0, 0.55); // fat-tailed multiplier, independent of followers
  const finalViews = Math.max(50, Math.round(followers * uniform(rng, 0.15, 0.9) * reachFactor));

  const resurface = chance(rng, 0.12);

  // Irregular observation schedule: dense early fractions, sparse late ones, with jitter, and
  // some fractions dropped entirely to model missing snapshots.
  const scheduleFractions = [0.01, 0.03, 0.07, 0.14, 0.25, 0.4, 0.6, 0.8, 1.0]
    .map((f) => clamp(f + jitter(rng, 0.015), 0.005, 1))
    .filter(() => chance(rng, 0.82)) // ~18% of scheduled points are simply missing
    .sort((a, b) => a - b);
  if (scheduleFractions.length === 0) scheduleFractions.push(1.0);
  // PLATEAU. Previously a 1.0 fraction was appended unconditionally, so every post — however old —
  // had an observation right up to `now`, and nothing ever went quiet. Real old posts stop being
  // re-observed: only recent ones are still being watched closely.
  const isOldPost = ageMs > 60 * 86_400_000;
  const lastFrac = scheduleFractions[scheduleFractions.length - 1];
  if (isOldPost) {
    // Stop observing somewhere in the last third of its life, leaving a real gap since `now`.
    const stopAt = clamp(0.62 + jitter(rng, 0.12), 0.5, 0.93);
    const trimmed = scheduleFractions.filter((f) => f <= stopAt);
    scheduleFractions.length = 0;
    scheduleFractions.push(...(trimmed.length >= 2 ? trimmed : [0.05, stopAt]));
  } else if (lastFrac < 0.98) {
    scheduleFractions.push(1.0);
  }

  const snapshots: PostMetricSnapshotRow[] = [];

  let prevViews = 0;
  let prevLikes = 0;
  let prevComments = 0;
  let prevShares = 0;
  let prevSaves = 0;
  let finalLikes = 0;
  let finalComments = 0;
  let finalShares = 0;
  let finalSaves = 0;

  for (let i = 0; i < scheduleFractions.length; i++) {
    const frac = scheduleFractions[i];
    const observedAtMs = Math.round(postedAtMs + frac * ageMs);
    let views = Math.round(viewsAtFraction(rng, finalViews, frac, resurface));
    views = Math.max(views, prevViews); // monotonic outside explicit corrections

    const er = engagementRateAt(rng, baselineEr, views);
    let likes = Math.round(views * er);
    likes = Math.max(likes, prevLikes);

    // comments/shares/saves zero-inflated at low view counts; likes > comments >~ shares.
    const lowReach = views < 2000;
    const comments = Math.max(
      prevComments,
      zeroInflated(rng, lowReach ? 0.55 : 0.1, (r) => Math.round(likes * uniform(r, 0.03, 0.14))),
    );
    // Genuine noisy exception: shares occasionally exceed comments (a clip goes share-viral).
    const shareSkew = chance(rng, 0.08) ? uniform(rng, 1.1, 2.2) : uniform(rng, 0.35, 0.85);
    const shares = Math.max(
      prevShares,
      zeroInflated(rng, lowReach ? 0.6 : 0.15, (r) => Math.round(comments * shareSkew + uniform(r, 0, 3))),
    );
    const saves = Math.max(
      prevSaves,
      zeroInflated(rng, lowReach ? 0.5 : 0.12, (r) => Math.round(likes * uniform(r, 0.02, 0.09))),
    );

    // Partially unavailable metrics: null out one or two fields in ~10% of snapshots.
    const dropAField = chance(rng, 0.1);
    const fieldsToDrop = dropAField ? sample(rng, ['likes', 'comments', 'shares', 'saves'] as const, int(rng, 1, 2)) : [];

    snapshots.push({
      id: '', // assigned by caller
      licensed_asset_id: licensedAssetId,
      observed_at: new Date(observedAtMs).toISOString(),
      views,
      likes: fieldsToDrop.includes('likes') ? null : likes,
      comments: fieldsToDrop.includes('comments') ? null : comments,
      shares: fieldsToDrop.includes('shares') ? null : shares,
      saves: fieldsToDrop.includes('saves') ? null : saves,
      is_correction: false,
    });

    prevViews = views;
    prevLikes = likes;
    prevComments = comments;
    prevShares = shares;
    prevSaves = saves;
    finalLikes = likes;
    finalComments = comments;
    finalShares = shares;
    finalSaves = saves;
  }

  // Occasional explicit correction/deletion event: a platform-side bot-view purge or takedown
  // that legitimately DROPS a cumulative count. This is the only case where a later snapshot's
  // views may be lower than an earlier one, and it is always flagged `is_correction = true`.
  if (chance(rng, 0.07) && ageDays > 3) {
    const correctionAtMs = Math.round(postedAtMs + ageMs * uniform(rng, 0.5, 0.97));
    const purgeFraction = uniform(rng, 0.04, 0.18);
    const correctedViews = Math.max(0, Math.round(prevViews * (1 - purgeFraction)));
    const correctedLikes = Math.max(0, Math.round(prevLikes * (1 - purgeFraction)));
    snapshots.push({
      id: '',
      licensed_asset_id: licensedAssetId,
      observed_at: new Date(correctionAtMs).toISOString(),
      views: correctedViews,
      likes: correctedLikes,
      comments: prevComments,
      shares: prevShares,
      saves: prevSaves,
      is_correction: true,
    });
    snapshots.sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  }

  return {
    finalViews: prevViews,
    finalLikes,
    finalComments,
    finalShares,
    finalSaves,
    snapshots,
  };
}
