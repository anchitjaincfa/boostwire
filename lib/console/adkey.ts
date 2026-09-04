import { AdIdentity } from '@/lib/contract/ids';
import type { AdIdentity as AdIdentityT } from '@/lib/contract/ids';

/**
 * URL encoding for an ad identity.
 *
 * `adIdentityKey()` in lib/contract/ids.ts joins the four platform ids with "/" — which cannot
 * survive as a single Next.js dynamic segment (`[adKey]`, not a catch-all route). `PlatformId` is
 * constrained to `[A-Za-z0-9_-]+`, so "." never appears inside a real id and is safe to use as the
 * URL-facing delimiter instead. This file is the ONLY place that encoding/decoding happens.
 */
const URL_DELIM = '.';

export function encodeAdKey(identity: AdIdentityT): string {
  return [identity.adAccountId, identity.campaignId, identity.adGroupId, identity.adId].join(URL_DELIM);
}

/** Parses a URL segment back into an AdIdentity, validating every part against PlatformId. */
export function decodeAdKey(param: string): AdIdentityT | null {
  const parts = param.split(URL_DELIM);
  if (parts.length !== 4) return null;
  const candidate = {
    adAccountId: parts[0],
    campaignId: parts[1],
    adGroupId: parts[2],
    adId: parts[3],
  };
  const parsed = AdIdentity.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/** Converts a raw `adIdentityKey()`-style string (slash-delimited) into the URL-safe form. */
export function reencodeAdKeyString(raw: string): string {
  return raw.split('/').join(URL_DELIM);
}
