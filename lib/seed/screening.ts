/**
 * Content-driven screening.
 *
 * Every finding here is a pure function of the asset's own fields — caption text, `features_minor`,
 * `music_source`. Nothing is a random label glued on afterward: a health claim in the caption is
 * what produces the health-claim finding; a post that features a minor is what produces the
 * co-rights finding; `music_source = 'general_library'` is what drives the commercial-music
 * review (TikTok's general library is not cleared for business/ad use).
 */
import type { MusicSource } from './types';

const HEALTH_CLAIM_PATTERNS: RegExp[] = [
  /\bcures?\b/i,
  /\bclinically proven\b/i,
  /\bmelts? (fat|belly fat)\b/i,
  /\breverses? aging\b/i,
  /\bcure(d|s)? my gut\b/i,
  /\bdoctor[- ]approved\b/i,
  /\bguaranteed results\b/i,
  /\bheals? (your )?inflammation\b/i,
  /\bno more (pain|anxiety|acne)\b/i,
];

const EARNINGS_CLAIM_PATTERNS: RegExp[] = [
  /\bmade \$[\d,]+k? (in|this)\b/i,
  /\bquit my job\b.*\bmade\b/i,
  /\bguaranteed (income|returns|profit)\b/i,
  /\bdoubled? (my|your) money\b/i,
];

export interface ScreeningResult {
  healthClaim: boolean;
  earningsClaim: boolean;
  minorFeatured: boolean;
  generalLibraryMusic: boolean;
  findings: Array<{
    rootCauseCode:
      | 'CLAIM_UNSUBSTANTIATED'
      | 'DISCLOSURE_INADEQUATE'
      | 'CO_RIGHTS_MISSING'
      | 'MUSIC_RIGHTS_MISSING';
    detectorId: string;
    summary: string;
  }>;
}

export function screenAsset(asset: {
  caption: string;
  featuresMinor: boolean;
  musicSource: MusicSource | null;
}): ScreeningResult {
  const healthClaim = HEALTH_CLAIM_PATTERNS.some((re) => re.test(asset.caption));
  const earningsClaim = EARNINGS_CLAIM_PATTERNS.some((re) => re.test(asset.caption));
  const minorFeatured = asset.featuresMinor;
  const generalLibraryMusic = asset.musicSource === 'general_library';

  const findings: ScreeningResult['findings'] = [];
  if (healthClaim) {
    const matched = HEALTH_CLAIM_PATTERNS.find((re) => re.test(asset.caption));
    findings.push({
      rootCauseCode: 'CLAIM_UNSUBSTANTIATED',
      detectorId: 'content-scan-health-claims',
      summary: `Caption contains an unsubstantiated health claim ("${matched?.source ?? 'health claim'}" pattern) — requires substantiation or removal before paid use.`,
    });
  }
  if (earningsClaim) {
    findings.push({
      rootCauseCode: 'DISCLOSURE_INADEQUATE',
      detectorId: 'content-scan-earnings-claims',
      summary: 'Caption implies a specific earnings/results outcome without the required "results not typical" disclosure.',
    });
  }
  if (minorFeatured) {
    findings.push({
      rootCauseCode: 'CO_RIGHTS_MISSING',
      detectorId: 'content-scan-minor-featured',
      summary: 'Post features a minor — guardian co-authorization and co-rights documentation are required before this asset can be licensed.',
    });
  }
  if (generalLibraryMusic) {
    findings.push({
      rootCauseCode: 'MUSIC_RIGHTS_MISSING',
      detectorId: 'content-scan-music-source',
      summary: "Audio track is sourced from TikTok's general music library, which is not cleared for commercial/ad use — requires a commercial track swap or sync license before paid use.",
    });
  }

  return { healthClaim, earningsClaim, minorFeatured, generalLibraryMusic, findings };
}
