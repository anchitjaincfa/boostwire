/**
 * The full background corpus generator.
 *
 * `generate(demoNow, seed)` is a pure function: the same inputs always produce byte-identical
 * output (see the determinism test in tests/seed/invariants.test.ts). Every random draw comes
 * from a named sub-stream of `seed` via `forkRng` — never `Math.random()`.
 *
 * The funnel taper (sourced -> screened -> offered -> accepted -> authorized -> imported ->
 * delivered) is implemented as NESTED SUBSETS: each stage's cohort is a random subset of the
 * previous stage's cohort, which structurally guarantees the taper without needing to reconcile
 * independently-sampled sets.
 *
 * Coverage EXPIRY is never independently decided — it is derived from `resolveWindow` against
 * `demoNow`, exactly as the real product would derive it. That is also what keeps the background
 * generator from ever accidentally manufacturing an extra SEV-0: a background deal whose window
 * has lapsed is, by construction, shown with its ads correctly paused/ended. The ONLY place an ad
 * is left delivering past its rights boundary is the hand-authored hero scenario in curated.ts.
 */
import { createHash } from 'node:crypto';

import { DEMO_TENANT_ID, DEMO_TENANT_SLUG, demoCredential } from '@/lib/contract/tenant';
import { resolveWindow } from '@/lib/contract/time';
import { clauseVersionId, obligationInstanceId, type Constraint } from '@/lib/contract/constraints';
import { fingerprint, FINGERPRINT_VERSION, type RootCauseCode } from '@/lib/contract/incident';

import { chance, clamp, forkRng, gaussian, int, lognormal, pick, pickWeighted, sample, uniform, uuidFrom, type RNG } from './rng';
import { buildBrands, buildCreators, buildDestinations, type CreatorPersona, type DestinationPersona } from './personas';
import { simulateMetrics } from './metrics';
import { screenAsset } from './screening';
import { buildCurated } from './curated';
import type {
  AcceptanceRecordRow,
  AppUserRow,
  AttestationRow,
  AuthorizationGrantRow,
  BrandRow,
  BriefRow,
  ClauseRow,
  CompiledControlRow,
  CreativeVersionRow,
  CreatorRow,
  AdvertiserDestinationRow,
  DealStage,
  DestinationMemberRow,
  EvidenceArtifactRow,
  HandoffRow,
  ImportManifestRow,
  IncidentEventRow,
  IncidentFindingRow,
  IncidentRow,
  LicenseTermRow,
  LicenseTermVersionRow,
  LicensedAssetRow,
  MagicLinkRow,
  MusicSource,
  ObservedAdRow,
  OfferDurationDays,
  OfferExclusivity,
  OfferRow,
  OfferState,
  PostMetricSnapshotRow,
  SeedCorpus,
  ShortlistItemRow,
  ShortlistRow,
  SourcedPostRow,
  SourcedPostStage,
  WinddownTaskRow,
} from './types';
import { OFFER_DURATION_DAYS } from './types';

/**
 * Deterministic demo token: never Math.random, never a real secret. Hashed with `sha256()`
 * below before storage — byte-identical to `lib/auth.ts#hashToken` (also plain
 * `sha256(token).hex()`), without importing that 'server-only'-guarded module into a plain seed
 * script. Only the plaintext returned here (surfaced via SCENARIO_MANIFEST.ts) ever leaves this
 * file — the stored `token_hash` column never yields a usable token on its own.
 */
function demoToken(label: string): string {
  return `demo-${label}`;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Matches lib/auth.ts#INVITE_TTL_MS. See the walkthroughMagicLinks comment for why this is
 * wall-clock (Date.now()), never derived from demoNow. */
const MAGIC_LINK_PLACEHOLDER_TTL_MS = 30 * 60 * 1000;

const iso = (ms: number): string => new Date(Math.round(ms)).toISOString();

/** Push a wall-clock-ish instant off weekends most of the time (weekend effects, visibly). */
function businessNudge(rng: RNG, ms: number): number {
  const day = new Date(ms).getUTCDay();
  if ((day === 0 || day === 6) && chance(rng, 0.78)) {
    const push = day === 0 ? 1 : 2;
    return ms + push * DAY_MS + uniform(rng, 1, 6) * HOUR_MS;
  }
  return ms;
}

/** Response time: hours to weeks, right-skewed (most responses are quick, some drag on). */
function responseDelayMs(rng: RNG, medianHours: number): number {
  return lognormal(rng, Math.log(medianHours), 0.9) * HOUR_MS;
}

function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** 19-digit numeric platform id string — deliberately shaped to lose precision as a JS number. */
function platformId(rng: RNG): string {
  return String(int(rng, 1, 9)) + Array.from({ length: 18 }, () => int(rng, 0, 9)).join('');
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

const CAPTION_BASE: Record<string, string[]> = {
  fitness: [
    'Leg day breakdown, form cues in the pinned comment.',
    'Tried the 12-3-30 thing everyone keeps talking about. Verdict inside.',
    'Recovery week looks like this now and I feel so much better for it.',
    'Answering the "how do you stay consistent" question one more time.',
  ],
  beauty: [
    'Three-step routine for the mornings I actually have time.',
    'Testing the viral primer everyone sent me. Wear-test at the end.',
    'Repotting my skincare shelf and being honest about what I actually use.',
  ],
  food: [
    'Fifteen minutes, one pan, dinner is done.',
    'Meal-prepping Sunday so future me stops ordering takeout.',
    'This is the sauce that saves every weeknight.',
  ],
  tech: [
    'Unboxing the thing everyone asked me about.',
    'Cable management update — three months later, still holding.',
    'Comparing the two most-requested budget picks side by side.',
  ],
  parenting: [
    'The car seat trick nobody told me about until week three.',
    'Bedtime routine, attempt number four hundred.',
    'What actually worked for the toddler tantrum phase.',
  ],
  finance: [
    'Breaking down my grocery budget line by line.',
    'The sinking fund method finally clicked for me.',
    'What my first year of tracking every dollar actually looked like.',
  ],
  gaming: [
    'Co-op run went sideways in the best way.',
    'Patch notes reaction, unedited.',
    'Speedrun attempt number too-many, still not mad about it.',
  ],
  home: [
    'Renter-friendly shelf hack that comes off the wall clean.',
    'Small space storage that actually holds up after a month.',
    'Corner that used to be a mess, now it is not.',
  ],
  fashion: [
    'Thrifted this and tailored it for under twenty bucks.',
    'Five outfits, one blazer, testing the capsule wardrobe claim.',
    'Restyling the piece I almost donated.',
  ],
  pets: [
    'Training log, week six — leash reactivity is finally easing up.',
    'The toy rotation trick that actually holds his attention.',
    'What the vet actually said about the food switch.',
  ],
};

const HEALTH_CLAIM_SUFFIXES = [
  ' This clinically proven routine melts belly fat in days.',
  ' Doctor-approved and it cures inflammation for good.',
  ' No more pain after one week, guaranteed results.',
];

const EARNINGS_CLAIM_SUFFIXES = [
  ' I made $4,200 this month doing exactly this, guaranteed income if you follow along.',
];

function buildCaption(rng: RNG, category: string, inject: 'health' | 'earnings' | null): string {
  const base = pick(rng, CAPTION_BASE[category] ?? CAPTION_BASE.home);
  if (inject === 'health') return base + pick(rng, HEALTH_CLAIM_SUFFIXES);
  if (inject === 'earnings') return base + pick(rng, EARNINGS_CLAIM_SUFFIXES);
  return base;
}

// ---------------------------------------------------------------------------
// Licensed assets (the "sourced" pool)
// ---------------------------------------------------------------------------

function distributeCounts(rng: RNG, n: number, total: number): number[] {
  const weights: (readonly [number, number])[] = [
    [0, 4], [1, 22], [2, 24], [3, 20], [4, 12], [5, 7], [6, 5], [7, 3], [8, 2], [9, 1],
  ];
  const counts = Array.from({ length: n }, () => pickWeighted(rng, weights));
  let sum = counts.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (sum !== total && guard < 200_000) {
    const i = int(rng, 0, n - 1);
    if (sum < total) {
      counts[i]++;
      sum++;
    } else if (counts[i] > 0) {
      counts[i]--;
      sum--;
    }
    guard++;
  }
  return counts;
}

const COHORT_OFFSET_DAYS = [150, 90, 35];

function pickPostedAtMs(rng: RNG, demoNowMs: number): number {
  const cohort = pickWeighted(rng, [[0, 0.32], [1, 0.4], [2, 0.22], [3, 0.06]] as const);
  if (cohort === 3) return demoNowMs - uniform(rng, 0, 14) * DAY_MS;
  const center = demoNowMs - COHORT_OFFSET_DAYS[cohort] * DAY_MS;
  return center + gaussian(rng) * 9 * DAY_MS;
}

const MUSIC_WEIGHTS: (readonly [MusicSource, number])[] = [
  ['original', 40],
  ['commercial_library', 38],
  ['general_library', 12],
  ['third_party', 10],
];

interface AssetBuild {
  row: LicensedAssetRow;
  creator: CreatorRow;
  persona: CreatorPersona;
}

function buildLicensedAssets(
  seed: number,
  tenantId: string,
  demoNowMs: number,
  creators: CreatorRow[],
  personas: CreatorPersona[],
  totalPosts: number,
): AssetBuild[] {
  const idRng = forkRng(seed, 'assets:ids');
  const countRng = forkRng(seed, 'assets:counts');
  const counts = distributeCounts(countRng, creators.length, totalPosts);

  // A small, EXPLICIT count of injected content triggers — precise control over incident volume,
  // rather than a free per-post probability that would blow past "healthy cases dominate".
  const healthInjectCount = 5;
  const earningsInjectCount = 2;
  const minorCount = 5;

  const eligibleIdx = (pred: (p: CreatorPersona) => boolean) =>
    personas.map((p, i) => (pred(p) ? i : -1)).filter((i) => i >= 0);

  const healthCategoryIdx = eligibleIdx((p) => ['fitness', 'beauty', 'food'].includes(p.category));
  const financeIdx = eligibleIdx((p) => p.category === 'finance');
  const allIdx = personas.map((_, i) => i);

  const flagRng = forkRng(seed, 'assets:flags');
  const healthTargets = new Set(sample(flagRng, healthCategoryIdx.length ? healthCategoryIdx : allIdx, healthInjectCount));
  const earningsTargets = new Set(sample(flagRng, financeIdx.length ? financeIdx : allIdx, earningsInjectCount));
  const minorTargets = new Set(sample(flagRng, allIdx, minorCount));

  const out: AssetBuild[] = [];
  for (let ci = 0; ci < creators.length; ci++) {
    const creator = creators[ci];
    const persona = personas[ci];
    const n = counts[ci];
    for (let k = 0; k < n; k++) {
      const rng = forkRng(seed, `assets:${creator.id}:${k}`);
      const postedAtMs = pickPostedAtMs(rng, demoNowMs);
      const platform = chance(rng, 0.9) ? 'tiktok' : pick(rng, ['instagram', 'youtube'] as const);
      const inject: 'health' | 'earnings' | null = healthTargets.has(ci) && k === 0
        ? 'health'
        : earningsTargets.has(ci) && k === 0
          ? 'earnings'
          : null;
      const caption = buildCaption(rng, persona.category, inject);
      const featuresMinor = minorTargets.has(ci) && k === 0;
      const musicSource: MusicSource = platform === 'tiktok' ? pickWeighted(rng, MUSIC_WEIGHTS) : 'original';

      const row: LicensedAssetRow = {
        id: uuidFrom(idRng),
        tenant_id: tenantId,
        creator_id: creator.id,
        platform,
        platform_url: `https://www.tiktok.com/@${creator.handle}/video/${platformId(rng)}`,
        caption,
        posted_at: iso(postedAtMs),
        duration_s: int(rng, 8, 180),
        music_source: musicSource,
        features_minor: featuresMinor,
        created_at: iso(postedAtMs + uniform(rng, 0, 6) * HOUR_MS),
      };
      out.push({ row, creator, persona });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pricing — noisy, sub-linear in followers, co-varying with duration/exclusivity/edits/geo
// ---------------------------------------------------------------------------

type Exclusivity = 'none' | 'category' | 'total';

function computePriceUsd(
  rng: RNG,
  followers: number,
  durationDays: number,
  exclusivity: Exclusivity,
  editsAllowedCount: number,
  multiCountry: boolean,
): number {
  const base = 250 + Math.pow(followers, 0.55) * 0.85; // sub-linear: NOT a linear function of followers
  const durationFactor = 1 + durationDays / 60;
  const exclusivityFactor = exclusivity === 'total' ? 1.85 : exclusivity === 'category' ? 1.3 : 1.0;
  const editFactor = 1 + editsAllowedCount * 0.07;
  const geoFactor = multiCountry ? 1.15 : 1.0;
  const noise = lognormal(rng, 0, 0.32); // the noisy leverage/negotiation factor
  return Math.round(base * durationFactor * exclusivityFactor * editFactor * geoFactor * noise * 100) / 100;
}

// ---------------------------------------------------------------------------
// The deal pipeline
// ---------------------------------------------------------------------------

interface DealResult {
  stage: DealStage;
  licenseTerm?: LicenseTermRow;
  licenseTermVersions: LicenseTermVersionRow[];
  clauses: ClauseRow[];
  compiledControls: CompiledControlRow[];
  acceptanceRecords: AcceptanceRecordRow[];
  authorizationGrant?: AuthorizationGrantRow;
  attestations: AttestationRow[];
  evidenceArtifacts: EvidenceArtifactRow[];
  importManifest?: ImportManifestRow;
  creativeVersion?: CreativeVersionRow;
  observedAds: ObservedAdRow[];
  windowEndMs?: number;
  destinationId?: string;
  durationDays?: number;
  exclusivity?: Exclusivity;
  priceUsd?: number;
}

const DURATION_WEIGHTS: (readonly [number, number])[] = [[14, 10], [30, 35], [60, 30], [90, 15], [180, 10]];
const EXCLUSIVITY_WEIGHTS: (readonly [Exclusivity, number])[] = [['none', 65], ['category', 28], ['total', 7]];

function buildDeal(params: {
  seed: number;
  tenantId: string;
  demoNowMs: number;
  asset: AssetBuild;
  destinations: DestinationPersona[];
  targetStage: DealStage; // furthest stage this deal is allowed to reach
}): DealResult {
  const { seed, tenantId, demoNowMs, asset, destinations, targetStage } = params;
  const rng = forkRng(seed, `deal:${asset.row.id}`);
  const idRng = forkRng(seed, `deal:${asset.row.id}:ids`);

  const destination = pick(rng, destinations);
  const postedAtMs = Date.parse(asset.row.posted_at);

  const licenseTermId = uuidFrom(idRng);
  const licenseTerm: LicenseTermRow = {
    id: licenseTermId,
    tenant_id: tenantId,
    licensed_asset_id: asset.row.id,
    destination_id: destination.id,
    creator_id: asset.creator.id,
    created_at: iso(postedAtMs + responseDelayMs(rng, 24 * 6)), // sourcing -> offer: hours to ~a week
  };

  const offeredAtMs = Date.parse(licenseTerm.created_at);
  const durationDays = pickWeighted(rng, DURATION_WEIGHTS);
  const exclusivity = pickWeighted(rng, EXCLUSIVITY_WEIGHTS);
  const editsAllowedCount = int(rng, 0, 4);
  const startTrigger = pickWeighted(rng, [
    ['signature', 50], ['fixed_date', 20], ['import_verified', 20], ['first_impression', 10],
  ] as const);
  const controllingTimezone = asset.persona.timezone;

  const windowStartDate = businessNudge(rng, offeredAtMs); // signature-adjacent
  const windowStartBare = new Date(windowStartDate).toISOString().slice(0, 10);
  const windowEndBare = new Date(windowStartDate + durationDays * DAY_MS).toISOString().slice(0, 10);
  // Computed early (not just in the 'imported' section below) so the authorization attestations
  // can attest PRECISE instants that exactly match this window's real resolved boundaries —
  // bare-date strings parsed naively (no timezone) would drift from the timezone-aware boundary
  // by up to the UTC offset, which is exactly the kind of gap that would make a healthy,
  // inside-the-window delivery evaluate as `deliveredOutside` in lib/engine/coverage.ts.
  const resolvedWindow = resolveWindow({
    start: windowStartBare, end: windowEndBare, endInclusive: true, timezone: controllingTimezone,
  });

  const priceUsd = computePriceUsd(
    rng,
    asset.creator.followers,
    durationDays,
    exclusivity,
    editsAllowedCount,
    destination.countries.length > 1,
  );

  const version1: LicenseTermVersionRow = {
    id: uuidFrom(idRng),
    tenant_id: tenantId,
    license_term_id: licenseTermId,
    version_no: 1,
    start_trigger: startTrigger,
    window_start: windowStartBare,
    window_end: windowEndBare,
    end_inclusive: true,
    controlling_timezone: controllingTimezone,
    contract_terminated_at: null,
    price_usd: priceUsd,
    effective_from: iso(windowStartDate),
    supersedes_id: null,
    created_at: licenseTerm.created_at,
  };

  const clauses: ClauseRow[] = [];
  const compiledControls: CompiledControlRow[] = [];
  const addControl = (clauseNumber: string, text: string, constraint: Constraint) => {
    const cvid = clauseVersionId(clauseNumber, text);
    if (!clauses.some((c) => c.clause_version_id === cvid)) {
      clauses.push({ clause_version_id: cvid, tenant_id: tenantId, clause_number: clauseNumber, text });
    }
    compiledControls.push({
      obligation_instance_id: obligationInstanceId(licenseTermId, constraint),
      tenant_id: tenantId,
      license_term_version_id: version1.id,
      constraint_json: constraint,
      source_clause_version_id: cvid,
      created_at: version1.created_at,
    });
  };

  addControl('1.1', `Licensed use runs from ${windowStartBare} through ${windowEndBare}, inclusive, ${controllingTimezone} time.`, {
    k: 'time', start: windowStartBare, end: windowEndBare, inclusive: true, tz: controllingTimezone,
  });
  addControl('2.1', `Use is authorized only in the named destination account(s) of ${destination.legalEntity}.`, {
    k: 'advertiser', legalEntity: destination.legalEntity, businessCenterId: destination.businessCenterId, adAccountIds: destination.adAccountIds,
  });
  let spendCapUsd: number | null = null;
  if (chance(rng, 0.4)) {
    spendCapUsd = Math.round((500 + Math.pow(asset.creator.followers, 0.4) * 8) / 50) * 50;
    addControl('3.1', `Total paid spend behind this asset shall not exceed $${spendCapUsd}.`, { k: 'spend', capUsd: spendCapUsd });
  } else {
    addControl('3.1', 'No spend cap applies to this asset.', { k: 'spend', capUsd: null });
  }
  if (['fitness', 'beauty', 'finance'].includes(asset.persona.category) && chance(rng, 0.55)) {
    addControl('4.2', 'No health, earnings, or comparative claims may be made in paid use without substantiation on file.', {
      k: 'claims', forbidden: ['health', 'financial_earnings'],
    });
  }

  const result: DealResult = {
    stage: 'offered',
    licenseTerm,
    licenseTermVersions: [version1],
    clauses,
    compiledControls,
    acceptanceRecords: [],
    attestations: [],
    evidenceArtifacts: [],
    observedAds: [],
    destinationId: destination.id,
    durationDays,
    exclusivity,
    priceUsd,
  };

  const stageRank: Record<DealStage, number> = {
    sourced: 0, screened: 1, offered: 2, rejected: 2, accepted: 3, authorized: 4, imported: 5, delivered: 6, expired: 6, terminated: 6, superseded: 6,
  };
  if (stageRank[targetStage] < stageRank['accepted']) return result;

  // --- accepted ---------------------------------------------------------------------------
  const creatorAcceptedAtMs = businessNudge(rng, offeredAtMs + responseDelayMs(rng, 20));
  const buyerAcceptedAtMs = businessNudge(rng, creatorAcceptedAtMs + responseDelayMs(rng, 30));
  const contentHash = sha256(`${version1.id}|${windowStartBare}|${windowEndBare}|${priceUsd}`);
  result.acceptanceRecords.push(
    {
      id: uuidFrom(idRng), tenant_id: tenantId, license_term_version_id: version1.id, party: 'creator',
      typed_name: asset.persona.displayName, content_hash: contentHash, accepted_at: iso(creatorAcceptedAtMs),
      ip_hash: sha256(`ip:${asset.creator.id}`).slice(0, 32),
    },
    {
      id: uuidFrom(idRng), tenant_id: tenantId, license_term_version_id: version1.id, party: 'buyer',
      typed_name: `${destination.legalEntity} media desk`, content_hash: contentHash, accepted_at: iso(buyerAcceptedAtMs),
      ip_hash: sha256(`ip:${destination.id}`).slice(0, 32),
    },
  );
  result.stage = 'accepted';
  if (stageRank[targetStage] < stageRank['authorized']) return result;

  // --- authorized ---------------------------------------------------------------------------
  const authorizedAtMs = businessNudge(rng, buyerAcceptedAtMs + responseDelayMs(rng, 30));
  const method = pickWeighted(rng, [
    ['spark_code', 70], ['video_request', 10], ['account_level', 8], ['off_platform', 7], ['direct_sync', 5],
  ] as const);
  const credentialPlain = method === 'spark_code' ? demoCredential(int(rng, 1, 9000)) : null;
  const authorizationId = uuidFrom(idRng);
  result.authorizationGrant = {
    id: authorizationId, tenant_id: tenantId, license_term_id: licenseTermId, method,
    credentialPlain, platform_revoked_at: null, created_at: iso(authorizedAtMs),
  };
  // Creator attests BOTH ends of the authorization window they granted — matches the license (no
  // drama here; conflicting attestations are reserved for the hand-authored hero scenario in
  // curated.ts). PRECISE instants (resolvedWindow, not the bare-date written form) so a healthy
  // delivery inside this window can never read as `deliveredOutside` in lib/engine/coverage.ts
  // purely from a timezone-parsing mismatch between the license's written form and the
  // attestation's normalized_value.
  //
  // lib/engine/coverage.ts requires BOTH authorization.window_start AND authorization.window_end
  // to be independently corroborated (agreeing, current) by BOTH creator and buyer before the
  // authorization edge is `satisfied` — a creator-only, window_end-only attestation (the previous
  // version of this file) can NEVER prove coverage, no matter how healthy the deal actually is.
  const authWindowStartIso = iso(resolvedWindow.startMs);
  const authWindowEndIso = iso(resolvedWindow.endExclusiveMs - 1); // last covered instant, inclusive
  const creatorStartAttId = uuidFrom(idRng);
  const creatorEndAttId = uuidFrom(idRng);
  result.attestations.push(
    {
      id: creatorStartAttId, tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_start', normalized_value: authWindowStartIso, attesting_party: 'creator',
      attestor_id: asset.creator.id, recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation',
      evidence_ref: null, observed_at: iso(authorizedAtMs), recorded_at: iso(authorizedAtMs),
      supersedes_id: null, revoked_at: null,
    },
    {
      id: creatorEndAttId, tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_end', normalized_value: authWindowEndIso, attesting_party: 'creator',
      attestor_id: asset.creator.id, recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation',
      evidence_ref: null, observed_at: iso(authorizedAtMs), recorded_at: iso(authorizedAtMs),
      supersedes_id: null, revoked_at: null,
    },
  );
  result.stage = 'authorized';
  if (stageRank[targetStage] < stageRank['imported']) return result;

  // --- imported ---------------------------------------------------------------------------
  const importedAtMs = businessNudge(rng, authorizedAtMs + responseDelayMs(rng, 40));
  const artifactId = uuidFrom(idRng);
  // Include the asset's short id: destination + date alone COLLIDES whenever one advertiser
  // imports two deals on the same day, and reusing an evidence filename across scenarios is
  // exactly the tell that exposes a synthetic corpus.
  const artifactFilename = `ads-manager-export_${destination.legalEntity.toLowerCase().replace(/[^a-z0-9]+/g, '-')}_${new Date(importedAtMs).toISOString().slice(0, 10)}_${asset.row.id.slice(0, 8)}.csv`;
  result.evidenceArtifacts.push({
    id: artifactId, tenant_id: tenantId, sha256: sha256(`${artifactFilename}:${asset.row.id}`),
    filename: artifactFilename, content_type: 'text/csv', byte_size: int(rng, 900, 40_000),
    uploaded_by: 'buyer-ops', uploaded_at: iso(importedAtMs),
  });
  const manifestId = uuidFrom(idRng);
  result.importManifest = {
    id: manifestId, tenant_id: tenantId, destination_id: destination.id, artifact_id: artifactId,
    dialect: 'tiktok_ads_manager_v3', row_count: int(rng, 1, 3), committed_at: iso(importedAtMs),
  };
  const creativeVersionId = uuidFrom(idRng);
  result.creativeVersion = {
    id: creativeVersionId, tenant_id: tenantId, licensed_asset_id: asset.row.id,
    observed_label: `Ads Manager creative — ${asset.creator.handle} — ${new Date(importedAtMs).toISOString().slice(0, 10)}`,
    edits: editsAllowedCount > 0 && chance(rng, 0.4) ? { captionChange: true } : {},
    created_at: iso(importedAtMs),
  };
  result.stage = 'imported';
  result.windowEndMs = resolvedWindow.endExclusiveMs; // resolvedWindow computed early, see above

  // Buyer's ORIGINAL corroborating attestation, read straight off the same CSV import — agrees
  // with the creator's values exactly (this is the healthy path; the hero scenario in curated.ts
  // is where these deliberately disagree). Without this half, `isProven()` can never be true no
  // matter how fresh the creator's side is — a one-sided attestation is `one_sided_only`, not proof.
  const buyerStartAttId = uuidFrom(idRng);
  const buyerEndAttId = uuidFrom(idRng);
  result.attestations.push(
    {
      id: buyerStartAttId, tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_start', normalized_value: authWindowStartIso, attesting_party: 'buyer',
      attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'csv_import',
      evidence_ref: artifactId, observed_at: iso(importedAtMs), recorded_at: iso(importedAtMs),
      supersedes_id: null, revoked_at: null,
    },
    {
      id: buyerEndAttId, tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
      claim_key: 'authorization.window_end', normalized_value: authWindowEndIso, attesting_party: 'buyer',
      attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'csv_import',
      evidence_ref: artifactId, observed_at: iso(importedAtMs), recorded_at: iso(importedAtMs),
      supersedes_id: null, revoked_at: null,
    },
  );

  // A small fraction of imports never actually deliver — the creative is rejected pre-flight.
  // `targetStage` tops out at 'imported' (there is no separate 'delivered' target bucket): the
  // actual delivery outcome is decided here, from the deal's own data, not from a stage gate.
  if (chance(rng, 0.15)) {
    result.observedAds.push(makeObservedAd({
      idRng, tenantId, manifestId, destination, creativeVersionId, status: 'rejected',
      firstDeliveredAt: null, lastDeliveredAt: null, spend: 0, impressions: 0, clicks: 0, conversions: 0,
    }));
    return result;
  }

  // --- delivered / expired-but-correctly-wound-down --------------------------------------
  const firstDeliveredAtMs = importedAtMs + uniform(rng, 1, 12) * HOUR_MS;
  const stillWithinWindow = firstDeliveredAtMs < resolvedWindow.endExclusiveMs && demoNowMs < resolvedWindow.endExclusiveMs;

  const category = asset.persona.category;
  const cpmUsd = uniform(rng, 6, 19);
  const ctr = clamp(uniform(rng, 0.004, 0.022) * (category === 'fashion' || category === 'beauty' ? 1.2 : 1), 0.002, 0.05);
  const cvr = clamp(uniform(rng, 0.015, 0.09), 0.005, 0.15);

  let lastDeliveredAtMs: number;
  let status: ObservedAdRow['status'];
  if (stillWithinWindow && chance(rng, 0.8)) {
    // Currently live: the SMALL live cohort.
    status = 'active';
    lastDeliveredAtMs = demoNowMs - uniform(rng, 0, 20) * HOUR_MS;
    result.stage = 'delivered';

    // A RECENT reconfirmation pair, superseding the originals, so both parties are CURRENT as of
    // demoNow regardless of how long ago the deal actually got authorized/imported — some cohorts
    // are 100+ days old, well past the 30-day default SLA (lib/contract/attestation.ts). This is
    // what lets a genuinely healthy, currently-delivering deal actually reach `verdict ===
    // 'covered'` when evaluated through the real evaluateCoverage() — periodic re-attestation on
    // an active flight is realistic, not just a test fixture.
    //
    // Draws from its OWN forked stream, never the shared `rng` — this is the one branch that
    // previously consumed an extra `uniform()` from `rng` here, which silently shifted every
    // later draw in this function (impressions, spend, the second-ad chance) for every currently
    // -delivering deal and perturbed downstream correlations that have nothing to do with
    // attestations. A new draw belongs on a stream nothing else reads from.
    const reconfirmRng = forkRng(seed, `deal:${asset.row.id}:reconfirm`);
    const reconfirmAtMs = clamp(demoNowMs - uniform(reconfirmRng, 0.5, 8) * DAY_MS, importedAtMs + HOUR_MS, demoNowMs);
    result.attestations.push(
      {
        id: uuidFrom(idRng), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
        claim_key: 'authorization.window_start', normalized_value: authWindowStartIso, attesting_party: 'creator',
        attestor_id: asset.creator.id, recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation',
        evidence_ref: null, observed_at: iso(reconfirmAtMs), recorded_at: iso(reconfirmAtMs),
        supersedes_id: creatorStartAttId, revoked_at: null,
      },
      {
        id: uuidFrom(idRng), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
        claim_key: 'authorization.window_end', normalized_value: authWindowEndIso, attesting_party: 'creator',
        attestor_id: asset.creator.id, recorded_by_actor_id: 'system:onboarding', method: 'typed_attestation',
        evidence_ref: null, observed_at: iso(reconfirmAtMs), recorded_at: iso(reconfirmAtMs),
        supersedes_id: creatorEndAttId, revoked_at: null,
      },
      {
        id: uuidFrom(idRng), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
        claim_key: 'authorization.window_start', normalized_value: authWindowStartIso, attesting_party: 'buyer',
        attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'screenshot',
        evidence_ref: null, observed_at: iso(reconfirmAtMs), recorded_at: iso(reconfirmAtMs),
        supersedes_id: buyerStartAttId, revoked_at: null,
      },
      {
        id: uuidFrom(idRng), tenant_id: tenantId, subject_type: 'authorization', subject_id: authorizationId,
        claim_key: 'authorization.window_end', normalized_value: authWindowEndIso, attesting_party: 'buyer',
        attestor_id: destination.id, recorded_by_actor_id: 'buyer-ops', method: 'screenshot',
        evidence_ref: null, observed_at: iso(reconfirmAtMs), recorded_at: iso(reconfirmAtMs),
        supersedes_id: buyerEndAttId, revoked_at: null,
      },
    );
  } else {
    // Correctly wound down — either the campaign simply ended, or the window lapsed and the
    // ad was (correctly) paused/ended at or before the boundary. No incident: this is the
    // healthy, expected case.
    const cutoffMs = Math.min(demoNowMs, resolvedWindow.endExclusiveMs) - uniform(rng, 2, 96) * HOUR_MS;
    lastDeliveredAtMs = Math.max(firstDeliveredAtMs, cutoffMs);
    status = chance(rng, 0.6) ? 'ended' : 'paused';
    result.stage = 'expired';
  }
  const flightDays = Math.max(0.25, (lastDeliveredAtMs - firstDeliveredAtMs) / DAY_MS);
  const dailyImpressions = Math.round((asset.creator.followers * uniform(rng, 0.4, 2.2)) / Math.max(7, durationDays / 3));
  const impressions = Math.max(50, Math.round(dailyImpressions * flightDays));
  const clicks = Math.min(impressions, Math.round(impressions * ctr));
  const conversions = Math.min(clicks, Math.round(clicks * cvr));
  const spendUsd = Math.round((impressions / 1000) * cpmUsd * 100) / 100;

  result.observedAds.push(makeObservedAd({
    idRng, tenantId, manifestId, destination, creativeVersionId, status,
    firstDeliveredAt: iso(firstDeliveredAtMs), lastDeliveredAt: iso(lastDeliveredAtMs),
    spend: spendUsd, impressions, clicks, conversions,
  }));

  // Reused destination/authorization: ~15% of delivered assets run a SECOND ad in a different
  // campaign against the same creative — a normal, healthy instance of "multiple ads consuming
  // one authorization", distinct from the hero's post-expiry duplicate-ads incident.
  if (result.stage === 'delivered' && chance(rng, 0.15)) {
    const secondSpend = Math.round(spendUsd * uniform(rng, 0.3, 0.9) * 100) / 100;
    const secondImpr = Math.round(impressions * uniform(rng, 0.3, 0.9));
    const secondClicks = Math.min(secondImpr, Math.round(secondImpr * ctr));
    const secondConv = Math.min(secondClicks, Math.round(secondClicks * cvr));
    result.observedAds.push(makeObservedAd({
      idRng, tenantId, manifestId, destination, creativeVersionId, status: 'active',
      firstDeliveredAt: iso(firstDeliveredAtMs + uniform(rng, 1, 5) * DAY_MS),
      lastDeliveredAt: iso(lastDeliveredAtMs),
      spend: secondSpend, impressions: secondImpr, clicks: secondClicks, conversions: secondConv,
    }));
  }

  return result;
}

function makeObservedAd(p: {
  idRng: RNG; tenantId: string; manifestId: string; destination: DestinationPersona; creativeVersionId: string;
  status: ObservedAdRow['status']; firstDeliveredAt: string | null; lastDeliveredAt: string | null;
  spend: number; impressions: number; clicks: number; conversions: number;
}): ObservedAdRow {
  return {
    id: uuidFrom(p.idRng),
    tenant_id: p.tenantId,
    manifest_id: p.manifestId,
    ad_account_id: pick(p.idRng, p.destination.adAccountIds),
    campaign_id: platformId(p.idRng),
    ad_group_id: platformId(p.idRng),
    ad_id: platformId(p.idRng),
    creative_version_id: p.creativeVersionId,
    status: p.status,
    first_delivered_at: p.firstDeliveredAt,
    last_delivered_at: p.lastDeliveredAt,
    spend_usd: p.spend,
    impressions: p.impressions,
    clicks: p.clicks,
    conversions: p.conversions,
  };
}

// ---------------------------------------------------------------------------
// Background incidents — every finding is a structural fact, never a random label.
// ---------------------------------------------------------------------------

function backgroundIncidents(params: {
  seed: number;
  tenantId: string;
  demoNowMs: number;
  assets: Map<string, AssetBuild>;
  deals: Map<string, DealResult>;
  operatorIds: string[];
}): { incidents: IncidentRow[]; findings: IncidentFindingRow[]; events: IncidentEventRow[] } {
  const { seed, tenantId, demoNowMs, assets, deals, operatorIds } = params;
  const incidents: IncidentRow[] = [];
  const findings: IncidentFindingRow[] = [];
  const events: IncidentEventRow[] = [];
  const idRng = forkRng(seed, 'incidents:bg:ids');

  const open = (input: {
    assetId: string;
    rootCauseCode: RootCauseCode;
    severity: IncidentRow['severity'];
    title: string;
    governedSubjectType: 'licensed_asset' | 'authorization' | 'destination' | 'observed_ad' | 'creative_version';
    obligationType: 'license_term' | 'authorization_grant' | 'compiled_control' | 'winddown_boundary';
    obligationInstanceId: string;
    remediationScopeType: 'license_term' | 'authorization' | 'destination_account' | 'observed_ad' | 'creative_version' | 'spend_control';
    remediationScopeId: string;
    openedAtMs: number;
    resolvedAtMs?: number;
    safeThroughMs?: number | null;
    runbookDeadlineMs?: number | null;
    findingRows: { detectorId: string; summary: string; payload?: Record<string, unknown> }[];
  }) => {
    const fp = fingerprint({
      fingerprintVersion: FINGERPRINT_VERSION,
      tenantId,
      rootCauseCode: input.rootCauseCode,
      governedSubjectType: input.governedSubjectType,
      governedSubjectId: input.assetId,
      obligationType: input.obligationType,
      obligationInstanceId: input.obligationInstanceId,
      remediationScopeType: input.remediationScopeType,
      remediationScopeId: input.remediationScopeId,
    });
    const existing = incidents.find((i) => i.fingerprint === fp);
    const incidentId = existing ? existing.id : uuidFrom(idRng);
    if (!existing) {
      const resolved = input.resolvedAtMs !== undefined;
      incidents.push({
        id: incidentId,
        tenant_id: tenantId,
        fingerprint: fp,
        root_cause_code: input.rootCauseCode,
        severity: input.severity,
        state: resolved ? 'resolved' : pickWeighted(forkRng(seed, `incidents:bg:state:${incidentId}`), [
          ['new', 40], ['acknowledged', 20], ['assigned', 20], ['in_remediation', 15], ['waiting_external', 5],
        ] as const),
        owner_id: pick(forkRng(seed, `incidents:bg:owner:${incidentId}`), operatorIds),
        title: input.title,
        opened_at: iso(input.openedAtMs),
        safe_through: input.safeThroughMs != null ? iso(input.safeThroughMs) : null,
        runbook_deadline: input.runbookDeadlineMs != null ? iso(input.runbookDeadlineMs) : null,
        exposure_predicates: [],
        suppressed_until: null,
        suppression_reason: null,
        resolved_at: resolved ? iso(input.resolvedAtMs!) : null,
        // Same value fed into the fingerprint above — see IncidentRow's own doc comment for why
        // this must match lib/engine/correlate.ts#scopeFor() exactly.
        governed_subject_type: input.governedSubjectType,
        governed_subject_id: input.assetId,
      });
      events.push({
        id: uuidFrom(idRng), incident_id: incidentId, kind: 'opened', actor: 'system:evaluator',
        at: iso(input.openedAtMs), evidence_ref: null, note: 'Opened by background rights evaluation.',
      });
      if (resolved) {
        events.push({
          id: uuidFrom(idRng), incident_id: incidentId, kind: 'resolved', actor: 'operator',
          at: iso(input.resolvedAtMs!), evidence_ref: null, note: 'Remediated; verified in a later evaluation pass.',
        });
      }
    }
    for (const f of input.findingRows) {
      findings.push({
        id: uuidFrom(idRng), incident_id: incidentId, detector_id: f.detectorId, summary: f.summary,
        payload: f.payload ?? {}, observed_at: iso(input.openedAtMs),
      });
    }
  };

  for (const [assetId, asset] of assets) {
    const deal = deals.get(assetId);
    if (!deal || !deal.licenseTerm) continue;
    const version = deal.licenseTermVersions[0];
    const stageOK = ['offered', 'accepted', 'authorized', 'imported', 'delivered', 'expired'].includes(deal.stage);
    if (!stageOK) continue;

    // --- Content screening findings, bundled into ONE incident per asset -------------------
    const screen = screenAsset({ caption: asset.row.caption, featuresMinor: asset.row.features_minor, musicSource: asset.row.music_source });
    if (screen.findings.length > 0) {
      const isLive = deal.observedAds.some((a) => a.status === 'active');
      const blocking = screen.minorFeatured || screen.generalLibraryMusic;
      const severity: IncidentRow['severity'] = blocking ? (isLive ? 'SEV_2' : 'SEV_1') : isLive ? 'SEV_2' : 'SEV_3';
      const primary = screen.findings[0];
      const openedAtMs = Date.parse(deal.licenseTerm.created_at) + responseDelayMs(forkRng(seed, `screen:${assetId}`), 12);
      open({
        assetId,
        rootCauseCode: primary.rootCauseCode,
        severity,
        title: `${primary.rootCauseCode.replace(/_/g, ' ').toLowerCase()} — ${asset.creator.handle}`,
        governedSubjectType: 'licensed_asset',
        obligationType: 'compiled_control',
        obligationInstanceId: deal.compiledControls[0]?.obligation_instance_id ?? version.id,
        remediationScopeType: 'license_term',
        remediationScopeId: deal.licenseTerm.id,
        openedAtMs,
        findingRows: screen.findings.map((f) => ({ detectorId: f.detectorId, summary: f.summary })),
      });
    }
  }

  return { incidents, findings, events };
}

// ---------------------------------------------------------------------------
// Top-level generate()
// ---------------------------------------------------------------------------

export function generate(demoNow: string, seed: number): SeedCorpus {
  const tenantId = DEMO_TENANT_ID;
  const demoNowMs = Date.parse(demoNow);
  if (Number.isNaN(demoNowMs)) throw new Error(`generate(): unparseable demoNow: ${demoNow}`);

  // --- App users --------------------------------------------------------------------------
  const userIdRng = forkRng(seed, 'appusers:ids');
  const appUsers: AppUserRow[] = [
    { id: uuidFrom(userIdRng), tenant_id: tenantId, email: 'admin@boostwire.example', display_name: 'Boostwire Admin', role: 'admin', password_hash: null, created_at: iso(demoNowMs - 400 * DAY_MS) },
    { id: uuidFrom(userIdRng), tenant_id: tenantId, email: 'ops.taylor@boostwire.example', display_name: 'Taylor Nakamura', role: 'operator', password_hash: null, created_at: iso(demoNowMs - 380 * DAY_MS) },
    { id: uuidFrom(userIdRng), tenant_id: tenantId, email: 'ops.reyes@boostwire.example', display_name: 'Reyes Almeida', role: 'operator', password_hash: null, created_at: iso(demoNowMs - 360 * DAY_MS) },
  ];
  const operatorIds = appUsers.filter((u) => u.role === 'operator').map((u) => u.id);

  // --- Personas ---------------------------------------------------------------------------
  const brandPersonas = buildBrands(seed, tenantId);
  const destinationPersonas = buildDestinations(seed, brandPersonas);
  const creatorPersonas = buildCreators(seed, 54); // + 6 hand-placed fixtures = 60

  const brands: BrandRow[] = brandPersonas.map((b) => ({
    id: b.id, tenant_id: tenantId, name: b.name, legal_entity: b.legalEntity, category: b.category,
    created_at: iso(demoNowMs - int(forkRng(seed, `brand:${b.id}:created`), 300, 700) * DAY_MS),
  }));
  const destinations: AdvertiserDestinationRow[] = destinationPersonas.map((d) => ({
    id: d.id, tenant_id: tenantId, brand_id: d.brandId, legal_entity: d.legalEntity,
    business_center_id: d.businessCenterId, ad_account_ids: d.adAccountIds, countries: d.countries,
    agency_of_record: d.agencyOfRecord, created_at: iso(demoNowMs - int(forkRng(seed, `dest:${d.id}:created`), 280, 690) * DAY_MS),
  }));
  const creators: CreatorRow[] = creatorPersonas.map((c) => ({
    id: c.id, tenant_id: tenantId, handle: c.handle, display_name: c.displayName, followers: c.followers,
    baseline_er: c.baselineEr, locale: c.locale, timezone: c.timezone, category: c.category, is_minor: c.isMinor,
    email: c.email,
    created_at: iso(demoNowMs - int(forkRng(seed, `creator:${c.id}:created`), 200, 650) * DAY_MS),
  }));

  // --- Licensed assets ("sourced") ---------------------------------------------------------
  const assetBuilds = buildLicensedAssets(seed, tenantId, demoNowMs, creators, creatorPersonas, 160);
  const assetsById = new Map(assetBuilds.map((a) => [a.row.id, a]));
  const licensedAssets = assetBuilds.map((a) => a.row);

  // --- Metrics time series -----------------------------------------------------------------
  const metricSnapshots: PostMetricSnapshotRow[] = [];
  const snapIdRng = forkRng(seed, 'metrics:ids');
  for (const a of assetBuilds) {
    const rng = forkRng(seed, `metrics:${a.row.id}`);
    const sim = simulateMetrics({
      rng, licensedAssetId: a.row.id, followers: a.creator.followers, baselineEr: a.creator.baseline_er,
      postedAtMs: Date.parse(a.row.posted_at), demoNowMs,
    });
    for (const snap of sim.snapshots) {
      metricSnapshots.push({ ...snap, id: uuidFrom(snapIdRng) });
    }
  }

  // --- Funnel: nested-subset taper ----------------------------------------------------------
  const eligible = assetBuilds.filter((a) => a.row.platform === 'tiktok');
  const funnelRng = forkRng(seed, 'funnel');
  const screenedN = Math.round(eligible.length * 0.9);
  const offeredN = Math.round(screenedN * 0.8);
  const acceptedN = Math.round(offeredN * 0.74);
  const authorizedN = Math.round(acceptedN * 0.8);
  const importedN = Math.round(authorizedN * 0.78);

  const screened = sample(funnelRng, eligible, screenedN);
  const offered = sample(funnelRng, screened, offeredN);
  const accepted = sample(funnelRng, offered, acceptedN);
  const authorized = sample(funnelRng, accepted, authorizedN);
  const imported = sample(funnelRng, authorized, importedN);

  const offeredIds = new Set(offered.map((a) => a.row.id));
  const acceptedIds = new Set(accepted.map((a) => a.row.id));
  const authorizedIds = new Set(authorized.map((a) => a.row.id));
  const importedIds = new Set(imported.map((a) => a.row.id));

  const dealStageByAssetId: Record<string, DealStage> = {};
  const deals = new Map<string, DealResult>();

  const licenseTerms: LicenseTermRow[] = [];
  const licenseTermVersions: LicenseTermVersionRow[] = [];
  const clauses: ClauseRow[] = [];
  const compiledControls: CompiledControlRow[] = [];
  const acceptanceRecords: AcceptanceRecordRow[] = [];
  const authorizationGrants: AuthorizationGrantRow[] = [];
  const attestations: AttestationRow[] = [];
  const evidenceArtifacts: EvidenceArtifactRow[] = [];
  const importManifests: ImportManifestRow[] = [];
  const creativeVersions: CreativeVersionRow[] = [];
  const observedAds: ObservedAdRow[] = [];
  const winddownTasks: WinddownTaskRow[] = [];

  for (const a of offered) {
    const targetStage: DealStage = importedIds.has(a.row.id)
      ? 'imported' // real terminal stage is refined inside buildDeal (delivered/expired/imported)
      : authorizedIds.has(a.row.id)
        ? 'authorized'
        : acceptedIds.has(a.row.id)
          ? 'accepted'
          : 'offered';
    const deal = buildDeal({ seed, tenantId, demoNowMs, asset: a, destinations: destinationPersonas, targetStage });
    deals.set(a.row.id, deal);
    dealStageByAssetId[a.row.id] = deal.stage;

    if (deal.licenseTerm) licenseTerms.push(deal.licenseTerm);
    licenseTermVersions.push(...deal.licenseTermVersions);
    clauses.push(...deal.clauses);
    compiledControls.push(...deal.compiledControls);
    acceptanceRecords.push(...deal.acceptanceRecords);
    if (deal.authorizationGrant) authorizationGrants.push(deal.authorizationGrant);
    attestations.push(...deal.attestations);
    evidenceArtifacts.push(...deal.evidenceArtifacts);
    if (deal.importManifest) importManifests.push(deal.importManifest);
    if (deal.creativeVersion) creativeVersions.push(deal.creativeVersion);
    observedAds.push(...deal.observedAds);
  }
  for (const a of screened) {
    if (!offeredIds.has(a.row.id)) dealStageByAssetId[a.row.id] = 'screened';
  }

  // =============================================================================================
  // Portal identity + commercial workflow (db/migrations/0002_workflow.sql).
  //
  // Without this section the creator portal and the buyer handoff cannot resolve ANYONE:
  //  - the creator portal resolves "whose offer is this" from a creator-role app_user.id that is
  //    seeded EQUAL to the corresponding creator.id (see w5/lib/creator-data.ts's own file-level
  //    comment) — so every creator needs a matching app_user row, not just the hero.
  //  - a handoff is unreachable without a destination_member row: a forwarded link must grant
  //    nothing (lib/auth.ts#isDestinationMember), so every destination needs at least one member.
  //  - the shortlist and creator-offer pages are rooted in `brief` -> `sourced_post` -> `offer` /
  //    `shortlist_item`, not directly in `licensed_asset` — so every deal that already has a
  //    license_term also gets a matching sourced_post + offer under a brief for its destination.
  // =============================================================================================
  const workflowIdRng = forkRng(seed, 'workflow:ids');

  // NOTE: creator-role app_users (one per creator, id === creator.id) are built further down,
  // from `mergedCreators` (background + curated) — NOT here from the background-only `creators`
  // array. The hero creator (Zara) only exists in `curated.creators`; building this list too
  // early left her magic link pointing at a creator with no app_user at all.

  // --- Buyer portal identities + destination membership -----------------------------------------
  const buyerAppUsers: AppUserRow[] = [];
  const destinationMembers: DestinationMemberRow[] = [];
  const briefs: BriefRow[] = [];
  const briefIdByDestination = new Map<string, string>();
  const BUYER_PASSWORD_PLACEHOLDER = 'scrypt$00$00'; // unusable: 1-byte key can never equal a real 64-byte scrypt key

  for (const dest of destinations) {
    const brand = brands.find((b) => b.id === dest.brand_id)!;
    const slug = dest.legal_entity.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const buyerId = uuidFrom(workflowIdRng);
    buyerAppUsers.push({
      id: buyerId, tenant_id: tenantId,
      // Include a stable per-destination discriminator: two destinations CAN share a legal entity
      // (a brand with separate regional ad accounts, or a subsidiary), and `app_user` has
      // `unique (tenant_id, email)`.
      email: `media-desk+${dest.id.slice(0, 8)}@${slug || 'buyer'}.example`,
      display_name: `${dest.legal_entity} media desk`,
      role: 'buyer', password_hash: BUYER_PASSWORD_PLACEHOLDER,
      created_at: dest.created_at,
    });
    destinationMembers.push({ destination_id: dest.id, user_id: buyerId, added_at: dest.created_at });

    const briefId = uuidFrom(workflowIdRng);
    briefIdByDestination.set(dest.id, briefId);
    const product = pick(forkRng(seed, `workflow:brief:${dest.id}:product`), ['awareness', 'traffic', 'conversions', 'app_installs', 'retention'] as const);
    briefs.push({
      id: briefId, tenant_id: tenantId, brand_id: brand.id, destination_id: dest.id,
      name: `${brand.name} — ${dest.legal_entity} brief`, product_sku: null, objective: product,
      kpi: null, target_geos: dest.countries, budget_usd: null, flight_start: null, flight_end: null,
      landing_url: null, cta: null, permitted_claims: [], forbidden_themes: [], competitor_terms: [],
      target_cpa_usd: null, status: 'active', created_at: dest.created_at,
    });
  }

  // --- sourced_post + offer: one pair per deal that reached at least 'offered' ------------------
  function nearestOfferDuration(days: number): OfferDurationDays {
    return OFFER_DURATION_DAYS.reduce((best, cur) => (Math.abs(cur - days) < Math.abs(best - days) ? cur : best));
  }
  function mapDealToWorkflowStage(
    rng: RNG,
    dealStage: DealStage,
  ): { sourcedStage: SourcedPostStage; offerState: OfferState } {
    switch (dealStage) {
      case 'offered': {
        const outcome = pickWeighted(rng, [['sent', 55], ['countered', 15], ['declined', 15], ['expired', 15]] as const);
        const sourcedStage: SourcedPostStage = outcome === 'declined' ? 'rejected' : outcome === 'expired' ? 'abandoned' : 'offered';
        return { sourcedStage, offerState: outcome };
      }
      case 'accepted':
        return { sourcedStage: 'accepted', offerState: 'accepted' };
      case 'authorized':
      case 'imported':
      case 'delivered':
        return { sourcedStage: 'licensed', offerState: 'accepted' };
      case 'expired':
        return { sourcedStage: 'expired', offerState: 'accepted' };
      default:
        return { sourcedStage: 'sourced', offerState: 'draft' };
    }
  }

  const sourcedPosts: SourcedPostRow[] = [];
  const offers: OfferRow[] = [];
  const handoffs: HandoffRow[] = [];

  for (const [assetId, deal] of deals) {
    if (!deal.licenseTerm || !deal.destinationId) continue;
    const asset = assetsById.get(assetId)!;
    const briefId = briefIdByDestination.get(deal.destinationId)!;
    const wfRng = forkRng(seed, `workflow:deal:${assetId}`);
    const { sourcedStage, offerState } = mapDealToWorkflowStage(wfRng, deal.stage);

    const sourcedPostId = uuidFrom(workflowIdRng);
    sourcedPosts.push({
      id: sourcedPostId, tenant_id: tenantId, brief_id: briefId, licensed_asset_id: assetId,
      priority_points: int(wfRng, 10, 95), component_scores: {}, stage: sourcedStage,
      sourced_at: asset.row.created_at,
    });

    const durationDays = nearestOfferDuration(deal.durationDays ?? 30);
    const exclusivity: OfferExclusivity = deal.exclusivity ?? 'none';
    const brandPrice = deal.priceUsd ?? null;
    const creatorAsk = brandPrice !== null ? Math.round(brandPrice * uniform(wfRng, 0.55, 0.8) * 100) / 100 : null;
    offers.push({
      id: uuidFrom(workflowIdRng), tenant_id: tenantId, sourced_post_id: sourcedPostId,
      creator_id: asset.creator.id, creator_ask_usd: creatorAsk, brand_price_usd: brandPrice,
      duration_days: durationDays, exclusivity, state: offerState,
      expires_at: offerState === 'sent' || offerState === 'countered' ? iso(Date.parse(deal.licenseTerm.created_at) + 14 * DAY_MS) : null,
      created_at: deal.licenseTerm.created_at,
    });

    // Handoff: only once the code has actually been issued (authorization_grant exists).
    if (deal.authorizationGrant) {
      const state: HandoffRow['state'] = deal.importManifest ? 'import_verified' : 'issued';
      handoffs.push({
        id: uuidFrom(workflowIdRng), tenant_id: tenantId, license_term_id: deal.licenseTerm.id,
        destination_id: deal.destinationId, state,
        import_verified_at: deal.importManifest ? deal.importManifest.committed_at : null,
        import_evidence_id: deal.importManifest ? (deal.evidenceArtifacts[0]?.id ?? null) : null,
        created_at: deal.authorizationGrant.created_at,
      });
    }
  }

  // --- A handful of renewals (superseded license_term_versions), one with a real gap ---------
  // Local (not module-scoped) so repeated calls to generate() never leak state between calls —
  // that would silently break the determinism guarantee.
  const incidentsGap: IncidentRow[] = [];
  const incidentEventsGap: IncidentEventRow[] = [];
  const deliveredAssetIds = [...deals.entries()].filter(([, d]) => d.stage === 'delivered').map(([id]) => id);
  const renewalTargets = sample(forkRng(seed, 'renewals'), deliveredAssetIds, Math.min(6, deliveredAssetIds.length));
  for (let i = 0; i < renewalTargets.length; i++) {
    const assetId = renewalTargets[i];
    const deal = deals.get(assetId)!;
    const v1 = deal.licenseTermVersions[0];
    const rng = forkRng(seed, `renewal:${assetId}`);
    const v1EndMs = deal.windowEndMs!;
    const hasGap = i === 0; // exactly one deliberate renewal-gap example among the background renewals
    const renewalSignedMs = hasGap ? v1EndMs + uniform(rng, 8, 16) * DAY_MS : v1EndMs - uniform(rng, 1, 6) * DAY_MS;
    const newDurationDays = pickWeighted(rng, DURATION_WEIGHTS);
    const newStartBare = new Date(Math.max(renewalSignedMs, v1EndMs)).toISOString().slice(0, 10);
    const newEndBare = new Date(Date.parse(`${newStartBare}T00:00:00Z`) + newDurationDays * DAY_MS).toISOString().slice(0, 10);
    const v2: LicenseTermVersionRow = {
      id: uuidFrom(forkRng(seed, `renewal:${assetId}:id`)),
      tenant_id: tenantId, license_term_id: v1.license_term_id, version_no: 2,
      start_trigger: 'signature', window_start: newStartBare, window_end: newEndBare, end_inclusive: true,
      controlling_timezone: v1.controlling_timezone, contract_terminated_at: null,
      price_usd: Math.round(v1.price_usd * uniform(rng, 0.95, 1.25) * 100) / 100,
      effective_from: iso(Math.max(renewalSignedMs, v1EndMs)), supersedes_id: v1.id, created_at: iso(renewalSignedMs),
    };
    licenseTermVersions.push(v2);

    if (hasGap) {
      const runbookDeadlineMs = v1EndMs + DAY_MS;
      const fp = fingerprint({
        // obligationInstanceId is the LICENSE TERM id (not the version id) — matches
        // lib/engine/correlate.ts#scopeFor()'s `input.licenseTermVersion.licenseTermId` exactly,
        // so a renewal (new license_term_version, same license_term) does not spawn a new
        // incident scope for an already-open gap.
        fingerprintVersion: FINGERPRINT_VERSION, tenantId, rootCauseCode: 'RENEWAL_GAP',
        governedSubjectType: 'licensed_asset', governedSubjectId: assetId, obligationType: 'license_term',
        obligationInstanceId: v1.license_term_id, remediationScopeType: 'license_term', remediationScopeId: v1.license_term_id,
      });
      const incidentId = uuidFrom(forkRng(seed, `renewal:${assetId}:incident`));
      const asset = assetsById.get(assetId)!;
      incidentsGap.push({
        id: incidentId, tenant_id: tenantId, fingerprint: fp, root_cause_code: 'RENEWAL_GAP', severity: 'SEV_2',
        state: 'resolved', owner_id: pick(rng, operatorIds), title: `Renewal gap — ${asset.creator.handle}`,
        opened_at: iso(v1EndMs - DAY_MS), safe_through: iso(v1EndMs), runbook_deadline: iso(runbookDeadlineMs),
        exposure_predicates: [], suppressed_until: null, suppression_reason: null, resolved_at: iso(renewalSignedMs),
        governed_subject_type: 'licensed_asset', governed_subject_id: assetId,
      });
      incidentEventsGap.push(
        { id: uuidFrom(forkRng(seed, `renewal:${assetId}:ev1`)), incident_id: incidentId, kind: 'opened', actor: 'system:evaluator', at: iso(v1EndMs - DAY_MS), evidence_ref: null, note: 'Coverage boundary approaching with no renewal on file.' },
        { id: uuidFrom(forkRng(seed, `renewal:${assetId}:ev2`)), incident_id: incidentId, kind: 'resolved', actor: 'operator', at: iso(renewalSignedMs), evidence_ref: null, note: 'Renewal signed after a real gap; ads had already been correctly paused for the gap window.' },
      );
    }
  }

  // --- Background incidents (screening findings; content-driven only) ------------------------
  const bg = backgroundIncidents({ seed, tenantId, demoNowMs, assets: assetsById, deals, operatorIds });

  // --- Curated hand-authored scenarios (hero + SEV-0s + edge-case fixtures) -----------------
  const curated = buildCurated(demoNow, tenantId, brands, destinations);

  // --- Merge background + curated arrays that the walkthrough section below needs to look up --
  const mergedCreators = [...creators, ...curated.creators];
  const mergedLicensedAssets = [...licensedAssets, ...curated.licensedAssets];
  const mergedLicenseTerms = [...licenseTerms, ...curated.licenseTerms];
  const mergedDestinations = [...destinations, ...curated.destinations];

  // --- Creator portal identities: one app_user per creator, id === creator.id ------------------
  // Built from the MERGED set (background + curated) — the hero creator (Zara) and every other
  // curated creator only exist in `curated.creators`; the hero magic link references her by
  // creator.id, so she needs an app_user with that same id or the walkthrough is dead on arrival.
  //
  // NOTE the email: `app_user` has `unique (tenant_id, email)`, but the persona fixtures
  // DELIBERATELY give two creators the same shared management address
  // (roster@northshoretalent.example) — that is a real thing agencies do, and the corpus is
  // supposed to exercise it. A shared CONTACT address is not a login IDENTITY, so the portal
  // account is keyed on the creator's own handle while `creator.email` keeps the real address.
  const creatorAppUsers: AppUserRow[] = mergedCreators.map((c) => ({
    id: c.id, tenant_id: tenantId,
    // Keyed on the creator ID, which is unique BY CONSTRUCTION. The handle is not a safe key
    // here: the corpus deliberately contains near-duplicate identities and a handle change, so
    // two personas can share one. The id makes collisions impossible rather than unlikely.
    email: `${c.handle}-${c.id.slice(0, 8)}@creators.boostwire.example`,
    display_name: c.display_name,
    role: 'creator', password_hash: null, created_at: c.created_at,
  }));

  // =============================================================================================
  // Walkthrough portal artifacts: the hero creator's offer, a magic link for it, a magic link
  // into the buyer handoff, a handoff row per curated scenario, and one shortlist ("one page,
  // five ads") for the Ferro Fitness brief the hero and DST fixture both live under.
  // =============================================================================================
  const walkthroughIdRng = forkRng(seed, 'walkthrough:ids');
  const walkthroughMagicLinks: MagicLinkRow[] = [];
  const walkthroughHandoffs: HandoffRow[] = [];
  const walkthroughSourcedPosts: SourcedPostRow[] = [];
  const walkthroughOffers: OfferRow[] = [];
  const walkthroughShortlists: ShortlistRow[] = [];
  const walkthroughShortlistItems: ShortlistItemRow[] = [];

  const heroCreator = mergedCreators.find((c) => c.handle === 'zara.lindqvist');
  const heroAsset = mergedLicensedAssets.find((a) => a.platform_url.includes('zara.lindqvist'));
  const heroLicenseTerm = heroAsset ? mergedLicenseTerms.find((lt) => lt.licensed_asset_id === heroAsset.id) : undefined;
  const ferroFitness = brands.find((b) => b.name === 'Ferro Fitness');
  const ferroDestination = ferroFitness ? mergedDestinations.find((d) => d.brand_id === ferroFitness.id) : undefined;
  const ferroBrief = ferroDestination ? briefIdByDestination.get(ferroDestination.id) : undefined;
  const ferroBuyerId = ferroDestination ? destinationMembers.find((m) => m.destination_id === ferroDestination.id)?.user_id : undefined;

  const heroCreatorMagicLinkToken = demoToken(`creator-offer-${heroCreator?.id ?? 'unknown'}`);
  const heroBuyerHandoffMagicLinkToken = demoToken(`buyer-handoff-${ferroBuyerId ?? 'unknown'}`);
  const heroShortlistToken = demoToken('shortlist-ferro-fitness');

  let heroSourcedPostId: string | null = null;
  if (heroCreator && heroAsset && heroLicenseTerm && ferroBrief) {
    heroSourcedPostId = uuidFrom(walkthroughIdRng);
    walkthroughSourcedPosts.push({
      id: heroSourcedPostId, tenant_id: tenantId, brief_id: ferroBrief, licensed_asset_id: heroAsset.id,
      priority_points: 92, component_scores: { reach: 40, brand_fit: 38, availability: 14 },
      stage: 'licensed', sourced_at: heroAsset.created_at,
    });
    const heroV1 = curated.licenseTermVersions.find((v) => v.license_term_id === heroLicenseTerm.id && v.version_no === 1);
    walkthroughOffers.push({
      id: uuidFrom(walkthroughIdRng), tenant_id: tenantId, sourced_post_id: heroSourcedPostId,
      creator_id: heroCreator.id, creator_ask_usd: heroV1 ? Math.round(heroV1.price_usd * 0.7 * 100) / 100 : null,
      brand_price_usd: heroV1 ? heroV1.price_usd : null, duration_days: 30, exclusivity: 'none',
      state: 'accepted', expires_at: null, created_at: heroLicenseTerm.created_at,
    });

    // Magic link the walkthrough opens as the creator — deterministic token, unconsumed.
    //
    // expires_at is WALL-CLOCK (`Date.now()`), deliberately NOT derived from `demoNow`: advancing
    // the demo clock in the time-travel simulator must never expire an auth token (same rule as
    // lib/auth.ts#INVITE_TTL_MS). `insert.ts` re-resolves this to a fresh wall-clock instant
    // immediately before the actual insert regardless — this value is only a placeholder so
    // `generate()`'s return type is satisfied when the corpus is inspected without ever being
    // inserted (e.g. the invariant tests). Because it reads the real clock, this is the one field
    // in the whole corpus that is NOT part of the (demoNow, seed) -> byte-identical guarantee.
    walkthroughMagicLinks.push({
      id: uuidFrom(walkthroughIdRng), tenant_id: tenantId, user_id: heroCreator.id,
      token_hash: sha256(heroCreatorMagicLinkToken), purpose: 'creator_offer',
      consumed_at: null, expires_at: new Date(Date.now() + MAGIC_LINK_PLACEHOLDER_TTL_MS).toISOString(),
      created_at: iso(demoNowMs - HOUR_MS),
    });
  }

  if (ferroBuyerId) {
    walkthroughMagicLinks.push({
      id: uuidFrom(walkthroughIdRng), tenant_id: tenantId, user_id: ferroBuyerId,
      token_hash: sha256(heroBuyerHandoffMagicLinkToken), purpose: 'buyer_handoff',
      consumed_at: null, expires_at: new Date(Date.now() + MAGIC_LINK_PLACEHOLDER_TTL_MS).toISOString(),
      created_at: iso(demoNowMs - HOUR_MS),
    });
  }

  // Handoffs for every curated scenario (hero, the two other SEV-0s, DST, midnight/renewal-gap) —
  // narratively state-matched, reusing the SAME license_term_id/destination_id those scenarios
  // already built. This is what makes '/h/<id>' reachable for each of them.
  const CURATED_HANDOFF_LABELS: { assetUrlIncludes: string; state: HandoffRow['state'] }[] = [
    { assetUrlIncludes: 'zara.lindqvist', state: 'import_verified' }, // hero: flight went live
    { assetUrlIncludes: 'marisol.fenwick', state: 'revoked' }, // sev0b: credential revoked after remediation
    { assetUrlIncludes: 'dmitri.builds', state: 'revealed' }, // sev0c: still open, code was revealed
    { assetUrlIncludes: 'petra.trains', state: 'issued' }, // DST fixture: authorized, not yet imported
    { assetUrlIncludes: 'owen.cooks', state: 'import_verified' }, // midnight/renewal-gap fixture: flew once
  ];
  for (const label of CURATED_HANDOFF_LABELS) {
    const asset = mergedLicensedAssets.find((a) => a.platform_url.includes(label.assetUrlIncludes));
    const lt = asset && mergedLicenseTerms.find((l) => l.licensed_asset_id === asset.id);
    if (!lt) continue;
    // Find the import manifest whose row_count/artifact actually belongs to THIS license term's
    // destination — unambiguous here since at most one curated scenario per destination reaches
    // 'import_verified' (hero on Ferro Fitness, the midnight fixture on Verdant Foods).
    const manifest = curated.importManifests.find((m) => m.destination_id === lt.destination_id);
    walkthroughHandoffs.push({
      id: uuidFrom(walkthroughIdRng), tenant_id: tenantId, license_term_id: lt.id, destination_id: lt.destination_id,
      state: label.state,
      import_verified_at: label.state === 'import_verified' && manifest ? manifest.committed_at : null,
      // Reuse the import manifest's OWN artifact_id rather than re-deriving it by filename match.
      import_evidence_id: label.state === 'import_verified' ? (manifest?.artifact_id ?? null) : null,
      created_at: lt.created_at,
    });
  }

  // Shortlist: "one page, five ads" for the Ferro Fitness brief — the hero post plus four
  // background posts already sourced under the same brief.
  if (ferroBrief && heroSourcedPostId) {
    const backgroundUnderFerro = sourcedPosts.filter((sp) => sp.brief_id === ferroBrief).slice(0, 4);
    const shortlistId = uuidFrom(walkthroughIdRng);
    walkthroughShortlists.push({
      id: shortlistId, tenant_id: tenantId, brief_id: ferroBrief, token_hash: sha256(heroShortlistToken),
      title: 'Ferro Fitness — Q3 shortlist', note: 'Five posts cleared for outreach this cycle.',
      created_at: iso(demoNowMs - 20 * DAY_MS), expires_at: iso(demoNowMs + 40 * DAY_MS),
    });
    const items = [heroSourcedPostId, ...backgroundUnderFerro.map((sp) => sp.id)];
    items.forEach((sourcedPostId, i) => {
      walkthroughShortlistItems.push({ shortlist_id: shortlistId, sourced_post_id: sourcedPostId, position: i + 1 });
    });
  }

  const funnel = {
    sourced: eligible.length,
    screened: screened.length,
    offered: offered.length,
    accepted: accepted.length,
    authorized: authorized.length,
    imported: imported.length,
    delivered: deliveredAssetIds.length + curated.deliveredCount,
  };

  const corpus: SeedCorpus = {
    tenant: { id: tenantId, slug: DEMO_TENANT_SLUG },
    appUsers: [...appUsers, ...creatorAppUsers, ...buyerAppUsers, ...curated.appUsers],
    brands: [...brands, ...curated.brands],
    destinations: mergedDestinations,
    creators: mergedCreators,
    licensedAssets: mergedLicensedAssets,
    creativeVersions: [...creativeVersions, ...curated.creativeVersions],
    metricSnapshots: [...metricSnapshots, ...curated.metricSnapshots],
    licenseTerms: mergedLicenseTerms,
    licenseTermVersions: [...licenseTermVersions, ...curated.licenseTermVersions],
    clauses: [...clauses, ...curated.clauses],
    compiledControls: [...compiledControls, ...curated.compiledControls],
    acceptanceRecords: [...acceptanceRecords, ...curated.acceptanceRecords],
    authorizationGrants: [...authorizationGrants, ...curated.authorizationGrants],
    attestations: [...attestations, ...curated.attestations],
    evidenceArtifacts: [...evidenceArtifacts, ...curated.evidenceArtifacts],
    importManifests: [...importManifests, ...curated.importManifests],
    observedAds: [...observedAds, ...curated.observedAds],
    incidents: [...bg.incidents, ...incidentsGap, ...curated.incidents],
    incidentFindings: [...bg.findings, ...curated.incidentFindings],
    incidentEvents: [...bg.events, ...incidentEventsGap, ...curated.incidentEvents],
    winddownTasks: [...winddownTasks, ...curated.winddownTasks],
    magicLinks: [...walkthroughMagicLinks, ...curated.magicLinks],
    destinationMembers: [...destinationMembers, ...curated.destinationMembers],
    handoffs: [...handoffs, ...walkthroughHandoffs, ...curated.handoffs],
    briefs: [...briefs, ...curated.briefs],
    sourcedPosts: [...sourcedPosts, ...walkthroughSourcedPosts, ...curated.sourcedPosts],
    offers: [...offers, ...walkthroughOffers, ...curated.offers],
    shortlists: [...walkthroughShortlists, ...curated.shortlists],
    shortlistItems: [...walkthroughShortlistItems, ...curated.shortlistItems],
    meta: {
      demoNow, seed, funnel,
      dealStageByAssetId: { ...dealStageByAssetId, ...curated.dealStageByAssetId },
      demoTokens: {
        heroCreatorOfferMagicLink: heroCreatorMagicLinkToken,
        heroBuyerHandoffMagicLink: heroBuyerHandoffMagicLinkToken,
        heroShortlistToken,
      },
    },
  };

  return corpus;
}

