/**
 * Ads Manager CSV ingestion.
 *
 * Codex round 3 called this the difference between a real control product and "a manual attestation
 * CRM": without a platform API, the honest substitute is evidence you can DIFF.
 *
 * SEAM GUARDS this file exists to satisfy:
 *  - "W3 may hash parsed/canonicalized CSV content; W0/W8 will expect SHA-256 of the ORIGINAL RAW
 *     BYTES." -> `hashRawBytes` runs on the request body BEFORE any parsing. CRLF vs LF must not
 *     change the hash of the same upload.
 *  - "TikTok ad-group IDs that look numeric may be parsed as JavaScript numbers, losing precision."
 *     -> every id stays a string, always.
 *  - "W3 may emit one finding per CSV row while W1 also runs detectors over the manifest, doubling
 *     every finding." -> this module emits NO findings. It commits a manifest and enqueues an
 *     outbox event. Only the evaluator writes findings.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { PlatformId } from '@/lib/contract/ids';

/** SHA-256 of the exact bytes uploaded. Never of parsed or normalized content. */
export function hashRawBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export const CsvDialect = z.enum(['tiktok_ads_manager_v1', 'meta_ads_manager_v1', 'generic_v1']);
export type CsvDialect = z.infer<typeof CsvDialect>;

/**
 * Header aliases, because real exports differ between locales and platform versions.
 * Left-hand side is the CANONICAL id vocabulary; nothing downstream sees the raw header.
 */
const HEADER_MAP: Record<CsvDialect, Record<string, string>> = {
  tiktok_ads_manager_v1: {
    'ad account id': 'adAccountId',
    'advertiser id': 'adAccountId',
    'campaign id': 'campaignId',
    'ad group id': 'adGroupId',
    'ad id': 'adId',
    'ad name': 'adName',
    'status': 'status',
    'cost': 'spendUsd',
    'total cost': 'spendUsd',
    'impressions': 'impressions',
    'clicks (destination)': 'clicks',
    'clicks': 'clicks',
    'conversions': 'conversions',
    'video id': 'platformAssetId',
    'tiktok post id': 'platformAssetId',
  },
  meta_ads_manager_v1: {
    'account id': 'adAccountId',
    'campaign id': 'campaignId',
    // Meta calls it an ad SET; the canonical vocabulary calls it an ad GROUP. Normalized here,
    // once, so that no downstream module ever needs to know the word "adSet".
    'ad set id': 'adGroupId',
    'ad id': 'adId',
    'ad name': 'adName',
    'delivery status': 'status',
    'amount spent (usd)': 'spendUsd',
    'impressions': 'impressions',
    'link clicks': 'clicks',
    'results': 'conversions',
  },
  generic_v1: {
    'ad_account_id': 'adAccountId',
    'campaign_id': 'campaignId',
    'ad_group_id': 'adGroupId',
    'ad_id': 'adId',
    'status': 'status',
    'spend_usd': 'spendUsd',
    'impressions': 'impressions',
    'clicks': 'clicks',
    'conversions': 'conversions',
  },
};

const STATUS_MAP: Record<string, ObservedRow['status']> = {
  active: 'active', delivering: 'active', 'in delivery': 'active',
  paused: 'paused', 'not delivering': 'paused', inactive: 'paused',
  ended: 'ended', completed: 'ended',
  deleted: 'deleted', removed: 'deleted',
  rejected: 'rejected', disapproved: 'rejected',
};

export interface ObservedRow {
  adAccountId: string;
  campaignId: string;
  adGroupId: string;
  adId: string;
  adName: string | null;
  platformAssetId: string | null;
  status: 'active' | 'paused' | 'ended' | 'deleted' | 'rejected' | 'unknown';
  spendUsd: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface ParseResult {
  rows: ObservedRow[];
  /** Rows that could not be understood — surfaced to the operator, never silently dropped. */
  rejected: { line: number; reason: string }[];
  dialect: CsvDialect;
}

/** Minimal RFC-4180 parser: quoted fields, escaped quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;               // CRLF and LF must parse identically
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function detectDialect(headers: readonly string[]): CsvDialect {
  const lower = headers.map((h) => h.trim().toLowerCase());
  if (lower.includes('ad group id') && (lower.includes('advertiser id') || lower.includes('ad account id'))) {
    return 'tiktok_ads_manager_v1';
  }
  if (lower.includes('ad set id')) return 'meta_ads_manager_v1';
  return 'generic_v1';
}

export function parseAdsExport(text: string, forcedDialect?: CsvDialect): ParseResult {
  const grid = parseCsv(text);
  if (grid.length === 0) return { rows: [], rejected: [{ line: 0, reason: 'empty file' }], dialect: 'generic_v1' };

  const headers = grid[0].map((h) => h.trim().toLowerCase());
  const dialect = forcedDialect ?? detectDialect(headers);
  const map = HEADER_MAP[dialect];

  const index: Partial<Record<string, number>> = {};
  headers.forEach((h, i) => {
    const canonical = map[h];
    if (canonical && index[canonical] === undefined) index[canonical] = i;
  });

  const rows: ObservedRow[] = [];
  const rejected: { line: number; reason: string }[] = [];

  for (let r = 1; r < grid.length; r++) {
    const cells = grid[r];
    const get = (k: string): string => {
      const i = index[k];
      return i === undefined ? '' : (cells[i] ?? '').trim();
    };

    const adAccountId = get('adAccountId');
    const adId = get('adId');
    if (!adAccountId || !adId) {
      rejected.push({ line: r + 1, reason: 'missing ad account id or ad id' });
      continue;
    }
    const ids = { adAccountId, campaignId: get('campaignId') || 'unknown', adGroupId: get('adGroupId') || 'unknown', adId };
    const bad = Object.entries(ids).find(([, v]) => !PlatformId.safeParse(v).success);
    if (bad) {
      rejected.push({ line: r + 1, reason: `malformed ${bad[0]}: ${JSON.stringify(bad[1])}` });
      continue;
    }

    const impressions = num(get('impressions'));
    const clicks = num(get('clicks'));
    const conversions = num(get('conversions'));
    // The database enforces these too; rejecting here gives a legible reason instead of a 500.
    if (clicks > impressions) {
      rejected.push({ line: r + 1, reason: `clicks (${clicks}) exceed impressions (${impressions})` });
      continue;
    }
    if (conversions > clicks) {
      rejected.push({ line: r + 1, reason: `conversions (${conversions}) exceed clicks (${clicks})` });
      continue;
    }

    rows.push({
      ...ids,
      adName: get('adName') || null,
      platformAssetId: get('platformAssetId') || null,
      status: STATUS_MAP[get('status').toLowerCase()] ?? 'unknown',
      spendUsd: money(get('spendUsd')),
      impressions, clicks, conversions,
    });
  }

  return { rows, rejected, dialect };
}

function num(v: string): number {
  const n = Number(v.replaceAll(',', ''));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}
function money(v: string): number {
  const n = Number(v.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Diff an imported manifest against what Boostwire believes it licensed.
 * Returns DIFFERENCES, not findings — the evaluator turns these into findings so that nothing is
 * ever counted twice.
 */
export interface ManifestDiff {
  unknownAds: ObservedRow[];
  adsInUnnamedAccounts: ObservedRow[];
  duplicateAdsPerAsset: { platformAssetId: string; ads: ObservedRow[] }[];
}

export function diffManifest(
  rows: readonly ObservedRow[],
  known: { namedAdAccountIds: readonly string[]; licensedPlatformAssetIds: readonly string[] },
): ManifestDiff {
  const adsInUnnamedAccounts = rows.filter((r) => !known.namedAdAccountIds.includes(r.adAccountId));
  const unknownAds = rows.filter(
    (r) => r.platformAssetId !== null && !known.licensedPlatformAssetIds.includes(r.platformAssetId),
  );

  const byAsset = new Map<string, ObservedRow[]>();
  for (const r of rows) {
    if (!r.platformAssetId) continue;
    const list = byAsset.get(r.platformAssetId) ?? [];
    list.push(r);
    byAsset.set(r.platformAssetId, list);
  }
  const duplicateAdsPerAsset = [...byAsset.entries()]
    .filter(([, ads]) => new Set(ads.map((a) => a.campaignId)).size > 1)
    .map(([platformAssetId, ads]) => ({ platformAssetId, ads }));

  return { unknownAds, adsInUnnamedAccounts, duplicateAdsPerAsset };
}
