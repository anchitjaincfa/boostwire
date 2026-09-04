/**
 * Data loading and writes for the creator portal (`app/(creator)/c/[token]`).
 *
 * SCHEMA ASSUMPTION — flagged prominently in the final report, please verify against whoever seeds
 * `app_user`: the given schema has no column linking a login identity (`app_user`) to a commercial
 * `creator` row. This file resolves "which creator is this magic link for" by assuming a
 * creator-role `app_user.id` is seeded EQUAL to the corresponding `creator.id`. If that is wrong,
 * every lookup here degrades to an honest empty state (never a crash, never someone else's offer) —
 * see `resolveCreatorOfferId`.
 *
 * Never selects `credential_ciphertext`: the creator SUPPLIES the code via `/code`, they never need
 * it read back to them, so this surface has no reason to touch that column at all.
 */
import 'server-only';
import type { Sql } from 'postgres';
import type { Attestation, ClaimKey } from '@/lib/contract/attestation';
import type { Constraint } from '@/lib/contract/constraints';
import { readJsonb, jsonbParam } from '@/lib/db';
import { encryptCredential, CREDENTIAL_KEY_VERSION_CURRENT } from '@/lib/credential-crypto';

export interface CreatorOfferView {
  offerId: string;
  offerState: 'draft' | 'sent' | 'countered' | 'accepted' | 'declined' | 'expired' | 'withdrawn';
  creatorId: string;
  creatorHandle: string;
  creatorDisplayName: string;
  sourcedPostId: string;
  licensedAssetId: string;
  assetPlatform: string;
  assetPlatformUrl: string;
  assetCaption: string;
  briefId: string;
  briefName: string;
  brandName: string;
  brandLegalEntity: string;
  destinationId: string | null;
  destinationLegalEntity: string | null;
  landingUrl: string | null;
  cta: string | null;
  permittedClaims: string[];
  targetGeos: string[];
  creatorAskUsd: number | null;
  brandPriceUsd: number | null;
  durationDays: number;
  exclusivity: 'none' | 'category' | 'total';
  licenseTermId: string | null;
  licenseTermVersionId: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  spendCapUsd: number | null;
  spendCapPresent: boolean;
  edits: { cutdowns: boolean; overlays: boolean; dubs: boolean; captionChange: boolean } | null;
  creatorAccepted: boolean;
  buyerAccepted: boolean;
  authorizationId: string | null;
  authorizationMethod: string | null;
  platformRevokedAt: string | null;
  payout: { id: string; amountUsd: number; state: string; taxReviewRequired: boolean } | null;
  events: { kind: string; actor: string; amountUsd: number | null; note: string | null; at: string }[];
}

/**
 * See the file-level assumption above. Prefers an in-flight offer (sent/countered) over a
 * historical one so a creator with several offers over time lands on the one still awaiting them.
 */
export async function resolveCreatorOfferId(sql: Sql, creatorUserId: string): Promise<string | null> {
  const [row] = await sql<{ id: string }[]>`
    select o.id
      from offer o
     where o.creator_id = ${creatorUserId}
     order by (o.state in ('sent', 'countered')) desc, o.created_at desc
     limit 1
  `;
  return row?.id ?? null;
}

export async function loadCreatorOffer(sql: Sql, offerId: string): Promise<CreatorOfferView | null> {
  const [row] = await sql<Record<string, unknown>[]>`
    select o.id as offer_id, o.state as offer_state, o.creator_ask_usd, o.brand_price_usd,
           o.duration_days, o.exclusivity,
           c.id as creator_id, c.handle as creator_handle, c.display_name as creator_display_name,
           sp.id as sourced_post_id, sp.brief_id,
           la.id as licensed_asset_id, la.platform as asset_platform, la.platform_url as asset_platform_url,
           la.caption as asset_caption,
           br.name as brief_name, br.landing_url, br.cta, br.permitted_claims, br.target_geos,
           br.destination_id as brief_destination_id,
           b.name as brand_name, b.legal_entity as brand_legal_entity,
           ad.legal_entity as destination_legal_entity,
           lt.id as license_term_id,
           ltv.id as license_term_version_id, ltv.window_start, ltv.window_end,
           coalesce((select count(*)::int from acceptance_record ar
                      where ar.license_term_version_id = ltv.id and ar.party = 'creator'), 0) as creator_accepted,
           coalesce((select count(*)::int from acceptance_record ar
                      where ar.license_term_version_id = ltv.id and ar.party = 'buyer'), 0) as buyer_accepted,
           ag.id as authorization_id, ag.method as authorization_method, ag.platform_revoked_at,
           pay.id as payout_id, pay.amount_usd as payout_amount_usd, pay.state as payout_state,
           pay.tax_review_required
      from offer o
      join creator c on c.id = o.creator_id
      join sourced_post sp on sp.id = o.sourced_post_id
      join licensed_asset la on la.id = sp.licensed_asset_id
      join brief br on br.id = sp.brief_id
      join brand b on b.id = br.brand_id
      left join advertiser_destination ad on ad.id = br.destination_id
      left join license_term lt on lt.licensed_asset_id = la.id
                                and lt.destination_id = br.destination_id
      left join lateral (
        select * from license_term_version v
         where v.license_term_id = lt.id
         order by v.version_no desc
         limit 1
      ) ltv on lt.id is not null
      left join authorization_grant ag on ag.license_term_id = lt.id
      left join payout pay on pay.license_term_id = lt.id and pay.creator_id = c.id
     where o.id = ${offerId}
     limit 1
  `;
  if (!row) return null;

  let edits: CreatorOfferView['edits'] = null;
  let spendCapUsd: number | null = null;
  let spendCapPresent = false;
  if (row.license_term_version_id) {
    // The row is typed Record<string, unknown>, so narrow before binding: postgres.js will not
    // accept an `unknown` as a query parameter.
    const ltvId = String(row.license_term_version_id);
    const controls = await sql<{ constraint_json: unknown }[]>`
      select constraint_json from compiled_control where license_term_version_id = ${ltvId}
    `;
    for (const c of controls) {
      const constraint = readJsonb<Constraint>(c.constraint_json, 'compiled_control.constraint_json');
      if (constraint.k === 'edit') {
        edits = {
          cutdowns: constraint.cutdowns,
          overlays: constraint.overlays,
          dubs: constraint.dubs,
          captionChange: constraint.captionChange,
        };
      }
      if (constraint.k === 'spend') {
        spendCapPresent = true;
        spendCapUsd = constraint.capUsd;
      }
    }
  }

  const events = await sql<{ kind: string; actor: string; amount_usd: number | null; note: string | null; at: string }[]>`
    select kind, actor, amount_usd, note, at from offer_event where offer_id = ${offerId} order by at asc
  `;

  return {
    offerId: String(row.offer_id),
    offerState: row.offer_state as CreatorOfferView['offerState'],
    creatorId: String(row.creator_id),
    creatorHandle: String(row.creator_handle),
    creatorDisplayName: String(row.creator_display_name),
    sourcedPostId: String(row.sourced_post_id),
    licensedAssetId: String(row.licensed_asset_id),
    assetPlatform: String(row.asset_platform),
    assetPlatformUrl: String(row.asset_platform_url),
    assetCaption: String(row.asset_caption ?? ''),
    briefId: String(row.brief_id),
    briefName: String(row.brief_name),
    brandName: String(row.brand_name),
    brandLegalEntity: String(row.brand_legal_entity),
    destinationId: row.brief_destination_id ? String(row.brief_destination_id) : null,
    destinationLegalEntity: row.destination_legal_entity ? String(row.destination_legal_entity) : null,
    landingUrl: row.landing_url ? String(row.landing_url) : null,
    cta: row.cta ? String(row.cta) : null,
    permittedClaims: (row.permitted_claims as string[] | null) ?? [],
    targetGeos: (row.target_geos as string[] | null) ?? [],
    creatorAskUsd: row.creator_ask_usd === null ? null : Number(row.creator_ask_usd),
    brandPriceUsd: row.brand_price_usd === null ? null : Number(row.brand_price_usd),
    durationDays: Number(row.duration_days),
    exclusivity: row.exclusivity as CreatorOfferView['exclusivity'],
    licenseTermId: row.license_term_id ? String(row.license_term_id) : null,
    licenseTermVersionId: row.license_term_version_id ? String(row.license_term_version_id) : null,
    windowStart: (row.window_start as string | null) ?? null,
    windowEnd: (row.window_end as string | null) ?? null,
    spendCapUsd,
    spendCapPresent,
    edits,
    creatorAccepted: Number(row.creator_accepted) > 0,
    buyerAccepted: Number(row.buyer_accepted) > 0,
    authorizationId: row.authorization_id ? String(row.authorization_id) : null,
    authorizationMethod: row.authorization_method ? String(row.authorization_method) : null,
    platformRevokedAt: toIso(row.platform_revoked_at),
    payout: row.payout_id
      ? {
          id: String(row.payout_id),
          amountUsd: Number(row.payout_amount_usd ?? 0),
          state: String(row.payout_state),
          taxReviewRequired: Boolean(row.tax_review_required),
        }
      : null,
    events: events.map((e) => ({
      kind: e.kind,
      actor: e.actor,
      amountUsd: e.amount_usd === null ? null : Number(e.amount_usd),
      note: e.note,
      at: toIso(e.at) ?? String(e.at),
    })),
  };
}

/**
 * Resolves the calling session to its offer, re-checking the creator-role requirement so a buyer
 * or admin session can never act on a creator route by accident.
 */
export async function requireCreatorOffer(
  sql: Sql,
  session: { userId: string; role: string } | null,
): Promise<{ userId: string; offer: CreatorOfferView } | null> {
  if (!session || session.role !== 'creator') return null;
  const offerId = await resolveCreatorOfferId(sql, session.userId);
  if (!offerId) return null;
  const offer = await loadCreatorOffer(sql, offerId);
  if (!offer) return null;
  return { userId: session.userId, offer };
}

function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

export async function recordOfferEvent(
  sql: Sql,
  input: { offerId: string; kind: string; actor: string; amountUsd?: number | null; note?: string | null },
): Promise<void> {
  await sql`
    insert into offer_event (offer_id, kind, actor, amount_usd, note)
    values (${input.offerId}, ${input.kind}, ${input.actor}, ${input.amountUsd ?? null}, ${input.note ?? null})
  `;
}

export async function counterOffer(sql: Sql, offerId: string, counterAskUsd: number, actor: string, note: string | null): Promise<void> {
  await sql`update offer set state = 'countered' where id = ${offerId}`;
  await recordOfferEvent(sql, { offerId, kind: 'countered', actor, amountUsd: counterAskUsd, note });
}

export async function acceptOffer(sql: Sql, offerId: string, actor: string): Promise<void> {
  await sql`update offer set state = 'accepted' where id = ${offerId}`;
  await recordOfferEvent(sql, { offerId, kind: 'accepted', actor });
}

export async function recordCreatorAcceptance(
  sql: Sql,
  input: { tenantId: string; licenseTermVersionId: string; typedName: string; contentHash: string },
): Promise<void> {
  await sql`
    insert into acceptance_record (tenant_id, license_term_version_id, party, typed_name, content_hash, accepted_at)
    values (${input.tenantId}, ${input.licenseTermVersionId}, 'creator', ${input.typedName}, ${input.contentHash}, now())
    on conflict (license_term_version_id, party) do nothing
  `;
}

/**
 * Writes an authorization grant. When a credential is supplied, it is ALWAYS encrypted via
 * `lib/credential-crypto.ts` (real AES-256-GCM) before it touches the database — an adversarial
 * review found this used to write `Buffer.from(code, 'utf8')` directly into a column named
 * `credential_ciphertext`, which was plaintext in every way that mattered. If `CREDENTIAL_KEY` is
 * not configured, `encryptCredential` throws `CredentialEncryptionNotConfiguredError` and this
 * function propagates it rather than falling back to storing the raw bytes — callers must treat
 * that as a failed write, not a degraded-but-successful one.
 */
export async function recordAuthorizationGrant(
  sql: Sql,
  input: {
    tenantId: string;
    licenseTermId: string;
    method: 'spark_code' | 'video_request' | 'account_level' | 'off_platform' | 'direct_sync';
    credential: string | null;
  },
): Promise<string> {
  const credentialBytes = input.credential === null ? null : encryptCredential(input.credential);
  const [row] = await sql<{ id: string }[]>`
    insert into authorization_grant (tenant_id, license_term_id, method, credential_ciphertext, credential_key_version)
    values (
      ${input.tenantId}, ${input.licenseTermId}, ${input.method},
      ${credentialBytes}, ${credentialBytes === null ? null : CREDENTIAL_KEY_VERSION_CURRENT}
    )
    returning id
  `;
  return row.id;
}

export async function writeCreatorWindowAttestation(
  sql: Sql,
  input: {
    tenantId: string;
    authorizationId: string;
    claimKey: ClaimKey;
    normalizedValue: unknown;
    attestorId: string;
    observedAt: string;
    recordedAt: string;
  },
): Promise<void> {
  const jsonValue = jsonbParam(input.normalizedValue);
  await sql`
    insert into attestation (
      tenant_id, subject_type, subject_id, claim_key, normalized_value,
      attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref,
      observed_at, recorded_at
    ) values (
      ${input.tenantId}, 'authorization', ${input.authorizationId}, ${input.claimKey}, ${jsonValue}::text::jsonb,
      'creator', ${input.attestorId}, ${input.attestorId}, 'typed_attestation', null,
      ${input.observedAt}, ${input.recordedAt}
    )
  `;
}

export async function requestRevocation(sql: Sql, offerId: string, actor: string, note: string): Promise<void> {
  await recordOfferEvent(sql, { offerId, kind: 'revocation_requested', actor, note });
}

export async function requestOfferDecline(sql: Sql, offerId: string, actor: string, note: string | null): Promise<void> {
  await sql`update offer set state = 'declined' where id = ${offerId}`;
  await recordOfferEvent(sql, { offerId, kind: 'declined', actor, note });
}

export async function loadAttestationsForSubject(sql: Sql, tenantId: string, subjectId: string): Promise<Attestation[]> {
  const rows = await sql<Record<string, unknown>[]>`
    select id, tenant_id, subject_type, subject_id, claim_key, normalized_value,
           attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref,
           observed_at, recorded_at, supersedes_id, revoked_at
      from attestation
     where tenant_id = ${tenantId} and subject_id = ${subjectId}
     order by observed_at desc
  `;
  return rows.map((r) => ({
    id: String(r.id),
    tenantId: String(r.tenant_id),
    subjectType: String(r.subject_type),
    subjectId: String(r.subject_id),
    claimKey: r.claim_key as ClaimKey,
    normalizedValue: readJsonb(r.normalized_value, 'attestation.normalized_value'),
    attestingParty: r.attesting_party as Attestation['attestingParty'],
    attestorId: String(r.attestor_id),
    recordedByActorId: String(r.recorded_by_actor_id),
    method: r.method as Attestation['method'],
    evidenceRef: r.evidence_ref ? String(r.evidence_ref) : null,
    observedAt: toIso(r.observed_at) ?? String(r.observed_at),
    recordedAt: toIso(r.recorded_at) ?? String(r.recorded_at),
    supersedesId: r.supersedes_id ? String(r.supersedes_id) : null,
    revokedAt: toIso(r.revoked_at),
  }));
}
