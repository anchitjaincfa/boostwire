/**
 * Canonical identifier vocabulary.
 *
 * SEAM GUARD (Codex round 4, W1<->W3): the predicted failure was one workstream emitting
 * `adGroupId` while another read `adSetId`, plus `accountId` vs `adAccountId` and
 * `postId` vs `assetId`. There is exactly ONE spelling for each concept and
 * `tests/contract/id-vocabulary.test.ts` fails the build if a banned alias appears in source.
 *
 * SEAM GUARD (numeric precision): every *platform* identifier is a `string`. TikTok ad-group ids
 * are 19 digits and silently lose precision if they ever touch a JavaScript `number`.
 */
import { z } from 'zod';

/** Opaque platform identifiers. ALWAYS strings — never numbers. See seam guard above. */
export const PlatformId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'platform ids are opaque alphanumeric strings, never parsed as numbers');

export const Uuid = z.string().uuid();

/**
 * The canonical id vocabulary. Left column is the ONLY accepted spelling.
 * Banned aliases are listed so the lint test can enforce them.
 */
// Only camelCase TYPESCRIPT identifiers are banned. snake_case spellings are deliberately absent:
// they are the real column names in SQL, so banning them would fire on every legitimate query.
// Bare English words ('campaign') are absent for the same reason — they appear in prose and copy.
export const CANONICAL_IDS = {
  adAccountId: ['accountId', 'adaccountId'],
  adGroupId: ['adSetId', 'adsetId', 'adgroupId'],
  adId: ['advertId'],
  campaignId: ['campaignID'],
  businessCenterId: ['bcId', 'businessCentreId'],
  assetId: ['postId', 'videoId'],
  creativeVersionId: ['creativeId', 'creativeRef'],
} as const satisfies Record<string, readonly string[]>;

export type CanonicalIdName = keyof typeof CANONICAL_IDS;

/** Every banned alias, flattened — consumed by the id-vocabulary lint test. */
export const BANNED_ID_ALIASES: readonly string[] = Object.values(CANONICAL_IDS).flat();

/**
 * Platform-side identity of a single running ad.
 *
 * `assetId` is the LICENSED asset. `creativeVersionId` is what was OBSERVED running.
 * They are deliberately separate: without that distinction Boostwire could "prove" that an ad
 * using post B is covered by an authorization for post A (Codex round 4, Q2).
 */
export const AdIdentity = z.object({
  adAccountId: PlatformId,
  campaignId: PlatformId,
  adGroupId: PlatformId,
  adId: PlatformId,
});
export type AdIdentity = z.infer<typeof AdIdentity>;

/** Stable, order-independent key for an ad across imports. */
export function adIdentityKey(a: AdIdentity): string {
  return `${a.adAccountId}/${a.campaignId}/${a.adGroupId}/${a.adId}`;
}
