import { describe, it, expect } from 'vitest';
import {
  hashRawBytes, parseCsv, parseAdsExport, detectDialect, diffManifest,
} from '@/lib/ingest/csv';
import {
  shortlistProjection, handoffProjection, assertNoSecrets,
  SHORTLIST_COLUMNS, toLaunchManifestCsv,
} from '@/lib/queries/serializers';

const enc = (s: string) => new TextEncoder().encode(s);

describe('evidence hashing', () => {
  it('hashes the ORIGINAL RAW BYTES, so CRLF and LF are different uploads', () => {
    // The seam: hashing parsed/normalized content would make these collide, and then two
    // materially different uploads would share one evidence reference.
    expect(hashRawBytes(enc('a,b\r\n1,2\r\n'))).not.toBe(hashRawBytes(enc('a,b\n1,2\n')));
  });

  it('is stable for identical bytes', () => {
    expect(hashRawBytes(enc('x'))).toBe(hashRawBytes(enc('x')));
  });
});

describe('csv parsing', () => {
  it('parses CRLF and LF to the same GRID even though their hashes differ', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual(parseCsv('a,b\n1,2\n'));
  });

  it('handles quoted fields containing commas and escaped quotes', () => {
    expect(parseCsv('a,b\n"x,y","he said ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x,y', 'he said "hi"'],
    ]);
  });
});

describe('platform id precision', () => {
  it('a 19-digit ad group id survives parsing exactly', () => {
    const big = '1798243999123456789';
    const csv = [
      'Ad account ID,Campaign ID,Ad group ID,Ad ID,Status,Impressions,Clicks,Conversions,Total cost',
      `7001,8001,${big},9101,Active,1000,10,1,"$1,234.56"`,
    ].join('\n');
    const { rows } = parseAdsExport(csv);
    expect(rows[0].adGroupId).toBe(big);
    // The failure this prevents:
    expect(String(Number(big))).not.toBe(big);
  });

  it('parses money with currency symbols and thousands separators', () => {
    const csv = [
      'Ad account ID,Campaign ID,Ad group ID,Ad ID,Status,Impressions,Clicks,Conversions,Total cost',
      '7001,8001,9001,9101,Active,1000,10,1,"$1,234.56"',
    ].join('\n');
    expect(parseAdsExport(csv).rows[0].spendUsd).toBe(1234.56);
  });
});

describe('dialect normalization', () => {
  it("Meta's 'Ad set ID' is normalized to the canonical adGroupId — nothing downstream sees 'adSet'", () => {
    const csv = [
      'Account ID,Campaign ID,Ad set ID,Ad ID,Delivery status,Impressions,Link clicks,Results,Amount spent (USD)',
      '7001,8001,9001,9101,Active,500,5,1,100.00',
    ].join('\n');
    const result = parseAdsExport(csv);
    expect(result.dialect).toBe('meta_ads_manager_v1');
    expect(result.rows[0].adGroupId).toBe('9001');
  });

  it('detects the TikTok dialect', () => {
    expect(detectDialect(['Advertiser ID', 'Campaign ID', 'Ad group ID', 'Ad ID']))
      .toBe('tiktok_ads_manager_v1');
  });
});

describe('malformed rows are rejected with a reason, never silently dropped', () => {
  const header = 'Ad account ID,Campaign ID,Ad group ID,Ad ID,Status,Impressions,Clicks,Conversions,Total cost';

  it('rejects clicks greater than impressions', () => {
    const { rows, rejected } = parseAdsExport([header, '7001,8001,9001,9101,Active,10,50,1,5'].join('\n'));
    expect(rows).toHaveLength(0);
    expect(rejected[0].reason).toMatch(/clicks .* exceed impressions/);
  });

  it('rejects conversions greater than clicks', () => {
    const { rejected } = parseAdsExport([header, '7001,8001,9001,9101,Active,100,5,50,5'].join('\n'));
    expect(rejected[0].reason).toMatch(/conversions .* exceed clicks/);
  });

  it('rejects a row with no ad id', () => {
    const { rejected } = parseAdsExport([header, '7001,8001,9001,,Active,100,5,1,5'].join('\n'));
    expect(rejected[0].reason).toMatch(/missing ad account id or ad id/);
  });
});

describe('manifest diff', () => {
  const row = (over: Partial<ReturnType<typeof mk>> = {}) => ({ ...mk(), ...over });
  function mk() {
    return {
      adAccountId: '7001', campaignId: '8001', adGroupId: '9001', adId: '9101',
      adName: null, platformAssetId: 'POST-A',
      status: 'active' as const, spendUsd: 0, impressions: 0, clicks: 0, conversions: 0,
    };
  }

  it('flags an ad running in an account not named on the licence', () => {
    const d = diffManifest([row({ adAccountId: '7999' })], {
      namedAdAccountIds: ['7001'], licensedPlatformAssetIds: ['POST-A'],
    });
    expect(d.adsInUnnamedAccounts).toHaveLength(1);
  });

  it('flags an ad consuming an asset that was never licensed', () => {
    const d = diffManifest([row({ platformAssetId: 'POST-Z' })], {
      namedAdAccountIds: ['7001'], licensedPlatformAssetIds: ['POST-A'],
    });
    expect(d.unknownAds).toHaveLength(1);
  });

  it('groups duplicate ads consuming one asset across DIFFERENT campaigns', () => {
    const d = diffManifest(
      [row({ adId: '9101', campaignId: '8001' }), row({ adId: '9202', campaignId: '8002' })],
      { namedAdAccountIds: ['7001'], licensedPlatformAssetIds: ['POST-A'] },
    );
    expect(d.duplicateAdsPerAsset).toHaveLength(1);
    expect(d.duplicateAdsPerAsset[0].ads).toHaveLength(2);
  });

  it('two ads in the SAME campaign are not a cross-campaign duplicate', () => {
    const d = diffManifest(
      [row({ adId: '9101' }), row({ adId: '9102' })],
      { namedAdAccountIds: ['7001'], licensedPlatformAssetIds: ['POST-A'] },
    );
    expect(d.duplicateAdsPerAsset).toHaveLength(0);
  });
});

describe('credentials never reach a public surface', () => {
  it('the shortlist projection cannot select the credential column', () => {
    const sql = shortlistProjection();
    expect(sql).not.toMatch(/credential/);
    expect(sql).not.toMatch(/password_hash/);
  });

  it('the handoff page projection also excludes it — the credential is a separate POST', () => {
    expect(handoffProjection()).not.toMatch(/credential/);
  });

  it('assertNoSecrets throws rather than returning a filtered list', () => {
    expect(() => assertNoSecrets([...SHORTLIST_COLUMNS, 'ag.credential_ciphertext'], 'shortlist'))
      .toThrow(/never select credential_ciphertext/);
  });

  it('an exported launch manifest carries no credential column', () => {
    const csv = toLaunchManifestCsv([
      {
        assetUrl: 'https://example.invalid/p/1', creatorHandle: 'maple.and.moss',
        destinationLegalEntity: 'Northwind Provisions LLC', adAccountIds: ['7001', '7002'],
        authorizationMethod: 'spark_code', observedWindowStart: '2026-09-01',
        observedWindowEnd: '2026-09-30', importStatus: 'verified',
      },
    ]);
    expect(csv).not.toMatch(/credential/i);
    expect(csv).not.toMatch(/DEMO-INVALID/);
    expect(csv.split('\n')[0]).toBe(
      'asset_url,creator_handle,advertiser_legal_entity,ad_account_id,authorization_method,observed_window_start,observed_window_end,import_status',
    );
    // One row per authorised account: dropping the second would hand the traffic team an
    // incomplete rights packet.
    expect(csv.split('\n')).toHaveLength(3);
    expect(csv).toContain('"7001"');
    expect(csv).toContain('"7002"');
  });
});
