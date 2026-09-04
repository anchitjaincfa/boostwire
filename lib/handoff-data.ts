/**
 * Data loading and writes for the authenticated, destination-bound buyer handoff
 * (`app/(handoff)/h/[id]`).
 *
 * `loadHandoff` uses `handoffProjection()` from `lib/queries/serializers.ts` — still no credential
 * column. `fetchCredentialForReveal` is the ONE function in this whole codebase permitted to touch
 * `CREDENTIAL_COLUMN`, and it is only ever called from `app/(handoff)/h/[id]/reveal/route.ts`,
 * itself gated by `authorizeReveal()`. Nothing else in this file, and nothing in the page, ever
 * selects it.
 */
import 'server-only';
import type { Sql } from 'postgres';
import {
  handoffProjection,
  CREDENTIAL_COLUMN,
  type LaunchManifestRow,
} from '@/lib/queries/serializers';
import type { Attestation, ClaimKey } from '@/lib/contract/attestation';
import { readJsonb, jsonbParam } from '@/lib/db';
import { decryptCredential, type DecryptedCredential } from '@/lib/credential-crypto';

export type HandoffState = 'issued' | 'revealed' | 'awaiting_verification' | 'import_verified' | 'revoked';

export interface HandoffView {
  id: string;
  tenantId: string;
  state: HandoffState;
  licenseTermId: string;
  licenseTermVersionId: string | null;
  licensedAssetId: string;
  /** `handoff.destination_id` — used for membership checks and FK writes. */
  destinationId: string;
  /**
   * TRUE when `handoff.destination_id <> license_term.destination_id`. An adversarial review found
   * that nothing previously enforced these match: membership was checked against the handoff's
   * destination while the authorization was loaded through the licence term's destination, so a
   * member of destination B could receive destination A's credential if the two ever disagreed.
   * Every caller MUST refuse outright when this is true — never pick one side and proceed.
   */
  destinationMismatch: boolean;
  destinationLegalEntity: string;
  businessCenterId: string;
  adAccountIds: string[];
  authorizationId: string | null;
  authorizationMethod: string | null;
  platformRevokedAt: string | null;
  platform: string;
  platformUrl: string;
  caption: string;
  postedAt: string;
  durationS: number | null;
  creatorHandle: string;
  creatorName: string;
  followers: number;
  windowStart: string | null;
  windowEnd: string | null;
  endInclusive: boolean | null;
  controllingTimezone: string | null;
  priceUsd: number | null;
  creatorAccepted: boolean;
  buyerAccepted: boolean;
  acceptanceHashCreator: string | null;
  acceptanceHashBuyer: string | null;
  importVerifiedAt: string | null;
}

/**
 * THE single authoritative load for the handoff surface. Everything — membership, the
 * authorization, the destination shown, the ad accounts — comes out of ONE query so nothing
 * downstream can accidentally mix a field sourced from `handoff.destination_id` with one sourced
 * from `license_term.destination_id`. `destinationMismatch` surfaces the case where those two
 * disagree (a data-integrity problem, not a "which one is right" question) so callers can refuse
 * outright rather than silently picking a side.
 *
 * The authorization is bound deterministically: `authorization_grant` is many-to-one against a
 * licence term (a corrected/replaced code inserts a NEW row), so this prefers the newest
 * NON-REVOKED grant, falling back to the newest grant if every one has been revoked (so revocation
 * still surfaces via `platformRevokedAt` rather than silently disappearing).
 */
export async function loadHandoff(sql: Sql, handoffId: string): Promise<HandoffView | null> {
  const projection = handoffProjection();
  const rows = await sql<Record<string, unknown>[]>`
    select h.id as handoff_id, h.tenant_id as handoff_tenant_id, h.state as handoff_state,
           h.license_term_id as handoff_license_term_id, h.destination_id as handoff_destination_id,
           h.import_verified_at,
           lt.destination_id as license_term_destination_id,
           ${sql.unsafe(projection)},
           la.id as licensed_asset_id,
           ltv.id as license_term_version_id,
           coalesce((select count(*)::int from acceptance_record ar
                      where ar.license_term_version_id = ltv.id and ar.party = 'creator'), 0) as creator_accepted,
           coalesce((select count(*)::int from acceptance_record ar
                      where ar.license_term_version_id = ltv.id and ar.party = 'buyer'), 0) as buyer_accepted,
           (select content_hash from acceptance_record
             where license_term_version_id = ltv.id and party = 'creator' limit 1) as creator_hash,
           (select content_hash from acceptance_record
             where license_term_version_id = ltv.id and party = 'buyer' limit 1) as buyer_hash
      from handoff h
      join license_term lt on lt.id = h.license_term_id
      join licensed_asset la on la.id = lt.licensed_asset_id
      join creator c on c.id = la.creator_id
      -- The authoritative destination for the AUTHORIZATION is the licence term's destination, not
      -- the handoff's. See destinationMismatch above for why both are still read out.
      join advertiser_destination ad on ad.id = lt.destination_id
      left join lateral (
        select * from license_term_version v
         where v.license_term_id = lt.id
         order by v.version_no desc
         limit 1
      ) ltv on true
      left join lateral (
        select * from authorization_grant g
         where g.license_term_id = lt.id
         order by (g.platform_revoked_at is null) desc, g.created_at desc
         limit 1
      ) ag on true
     where h.id = ${handoffId}
     limit 1
  `;
  const r = rows[0];
  if (!r) return null;

  return {
    id: String(r.handoff_id),
    tenantId: String(r.handoff_tenant_id),
    state: r.handoff_state as HandoffState,
    licenseTermId: String(r.handoff_license_term_id),
    licenseTermVersionId: r.license_term_version_id ? String(r.license_term_version_id) : null,
    licensedAssetId: String(r.licensed_asset_id),
    destinationId: String(r.handoff_destination_id),
    destinationMismatch: String(r.handoff_destination_id) !== String(r.license_term_destination_id),
    destinationLegalEntity: String(r.legal_entity),
    businessCenterId: String(r.business_center_id),
    adAccountIds: (r.ad_account_ids as string[] | null) ?? [],
    authorizationId: r.authorization_id ? String(r.authorization_id) : null,
    authorizationMethod: r.authorization_method ? String(r.authorization_method) : null,
    platformRevokedAt: toIso(r.platform_revoked_at),
    platform: String(r.platform),
    platformUrl: String(r.platform_url),
    caption: String(r.caption ?? ''),
    postedAt: toIso(r.posted_at) ?? String(r.posted_at),
    durationS: r.duration_s === null ? null : Number(r.duration_s),
    creatorHandle: String(r.creator_handle),
    creatorName: String(r.creator_name),
    followers: Number(r.followers ?? 0),
    windowStart: (r.window_start as string | null) ?? null,
    windowEnd: (r.window_end as string | null) ?? null,
    endInclusive: (r.end_inclusive as boolean | null) ?? null,
    controllingTimezone: (r.controlling_timezone as string | null) ?? null,
    priceUsd: r.price_usd === null || r.price_usd === undefined ? null : Number(r.price_usd),
    creatorAccepted: Number(r.creator_accepted) > 0,
    buyerAccepted: Number(r.buyer_accepted) > 0,
    acceptanceHashCreator: r.creator_hash ? String(r.creator_hash) : null,
    acceptanceHashBuyer: r.buyer_hash ? String(r.buyer_hash) : null,
    importVerifiedAt: toIso(r.import_verified_at),
  };
}

/**
 * The real, seeded members of a destination — used ONLY to populate the demo identity switcher
 * (`app/(handoff)/h/[id]/login/route.ts`) with a closed, server-verified list. Never accepts an
 * arbitrary submitted email; the switcher can only ever mint a link for someone already on this
 * list, scoped to the demo tenant.
 */
export async function loadDestinationMembers(
  sql: Sql,
  tenantId: string,
  destinationId: string,
): Promise<{ userId: string; email: string; displayName: string }[]> {
  const rows = await sql<{ id: string; email: string; display_name: string }[]>`
    select u.id, u.email, u.display_name
      from destination_member dm
      join app_user u on u.id = dm.user_id
     where dm.destination_id = ${destinationId} and u.tenant_id = ${tenantId}
     order by u.display_name asc
  `;
  return rows.map((r) => ({ userId: r.id, email: r.email, displayName: r.display_name }));
}

function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

/**
 * Exact scope match against open SEV-0/SEV-1 incidents, using `incident.governed_subject_type` /
 * `governed_subject_id` (`db/migrations/0005_incident_scope.sql`). Replaces an earlier
 * `payload::text ilike '%uuid%'` text search that an adversarial review found silently matched
 * NOTHING for seeded incidents — a false negative that let SEV-0 incidents through unblocked.
 *
 * Matches on every subject type the reveal could plausibly be scoped by: the licensed asset, the
 * authorization itself, and the destination. `licenseTermId` is deliberately NOT matched — it is
 * not one of `governedSubjectType`'s valid values in `lib/contract/incident.ts`.
 */
export async function loadBlockingIncidentSeverities(
  sql: Sql,
  tenantId: string,
  subjects: { licensedAssetId: string; authorizationId: string | null; destinationId: string },
): Promise<string[]> {
  try {
    const rows = await sql<{ severity: string }[]>`
      select distinct i.severity
        from incident i
       where i.tenant_id = ${tenantId}
         and i.state <> 'resolved'
         and i.severity in ('SEV_0', 'SEV_1')
         and (
           (i.governed_subject_type = 'licensed_asset' and i.governed_subject_id = ${subjects.licensedAssetId})
           or (i.governed_subject_type = 'destination' and i.governed_subject_id = ${subjects.destinationId})
           or (
             ${subjects.authorizationId !== null} and
             i.governed_subject_type = 'authorization' and i.governed_subject_id = ${subjects.authorizationId}
           )
         )
    `;
    return rows.map((r) => r.severity);
  } catch {
    // A failed incident lookup must not silently CLEAR the way for a reveal — treat as blocking.
    return ['SEV_0'];
  }
}

export async function loadLicenceAcceptance(
  sql: Sql,
  licenseTermVersionId: string | null,
): Promise<boolean> {
  if (!licenseTermVersionId) return false;
  const [row] = await sql<{ creator: number; buyer: number }[]>`
    select
      count(*) filter (where party = 'creator')::int as creator,
      count(*) filter (where party = 'buyer')::int as buyer
      from acceptance_record
     where license_term_version_id = ${licenseTermVersionId}
  `;
  return (row?.creator ?? 0) > 0 && (row?.buyer ?? 0) > 0;
}

/**
 * The ONLY function in this codebase allowed to select `CREDENTIAL_COLUMN`. Call it from nowhere
 * but the reveal route, and never log, cache, or persist its return value anywhere but the
 * `credential_reveal` audit row (which records that a reveal happened, never the value itself).
 *
 * Decrypts via `lib/credential-crypto.ts` (real AES-256-GCM). Propagates
 * `CredentialEncryptionNotConfiguredError` / `CredentialDecryptionError` rather than swallowing
 * them — a reveal that cannot actually decrypt the stored value must fail loudly, never fall back
 * to returning the raw bytes.
 */
export async function fetchCredentialForReveal(
  sql: Sql,
  authorizationId: string,
): Promise<DecryptedCredential | null> {
  const rows = await sql<{ credential: Buffer | null }[]>`
    select ${sql.unsafe(CREDENTIAL_COLUMN)} as credential
      from authorization_grant ag
     where ag.id = ${authorizationId}
     limit 1
  `;
  const raw = rows[0]?.credential ?? null;
  if (raw === null) return null;
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as unknown as string, 'hex');
  return decryptCredential(bytes);
}

export async function recordCredentialReveal(
  sql: Sql,
  input: {
    tenantId: string;
    authorizationId: string;
    destinationId: string;
    revealedTo: string;
  },
): Promise<void> {
  await sql`
    insert into credential_reveal (tenant_id, authorization_id, destination_id, revealed_to, step_up_ok)
    values (${input.tenantId}, ${input.authorizationId}, ${input.destinationId}, ${input.revealedTo}, true)
  `;
  await sql`
    insert into audit_event (tenant_id, actor, action, subject, detail)
    values (
      ${input.tenantId}, ${'user:' + input.revealedTo}, 'credential.revealed',
      ${'authorization_grant:' + input.authorizationId},
      ${jsonbParam({})}::text::jsonb
    )
  `;
}

export async function recordAcceptance(
  sql: Sql,
  input: {
    tenantId: string;
    licenseTermVersionId: string;
    party: 'creator' | 'buyer';
    typedName: string;
    contentHash: string;
  },
): Promise<void> {
  await sql`
    insert into acceptance_record (tenant_id, license_term_version_id, party, typed_name, content_hash, accepted_at)
    values (${input.tenantId}, ${input.licenseTermVersionId}, ${input.party}, ${input.typedName}, ${input.contentHash}, now())
    on conflict (license_term_version_id, party) do nothing
  `;
}

export interface AttestationInput {
  tenantId: string;
  subjectId: string;
  claimKey: ClaimKey;
  normalizedValue: unknown;
  attestingParty: 'creator' | 'buyer';
  attestorId: string;
  recordedByActorId: string;
  method: Attestation['method'];
  evidenceRef: string | null;
  observedAt: string;
  recordedAt: string;
}

/**
 * Writes one attestation, superseding the previous live attestation for the same
 * (tenant, subject, claim, party) if one exists — the correction chain the contract's
 * `assess()` walks via `supersedesId`.
 */
export async function writeAttestation(sql: Sql, input: AttestationInput): Promise<string> {
  const [prior] = await sql<{ id: string }[]>`
    select id from attestation
     where tenant_id = ${input.tenantId} and subject_id = ${input.subjectId}
       and claim_key = ${input.claimKey} and attesting_party = ${input.attestingParty}
       and revoked_at is null
     order by observed_at desc
     limit 1
  `;
  const jsonValue = jsonbParam(input.normalizedValue);
  const [inserted] = await sql<{ id: string }[]>`
    insert into attestation (
      tenant_id, subject_type, subject_id, claim_key, normalized_value,
      attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref,
      observed_at, recorded_at, supersedes_id
    ) values (
      ${input.tenantId}, 'authorization', ${input.subjectId}, ${input.claimKey}, ${jsonValue}::text::jsonb,
      ${input.attestingParty}, ${input.attestorId}, ${input.recordedByActorId}, ${input.method}, ${input.evidenceRef},
      ${input.observedAt}, ${input.recordedAt}, ${prior?.id ?? null}
    )
    returning id
  `;
  return inserted.id;
}

export async function loadAttestationsForSubject(
  sql: Sql,
  tenantId: string,
  subjectId: string,
): Promise<Attestation[]> {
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

export async function markImportVerified(
  sql: Sql,
  handoffId: string,
  evidenceArtifactId: string | null,
): Promise<void> {
  await sql`
    update handoff
       set state = 'import_verified', import_verified_at = now(),
           import_evidence_id = coalesce(${evidenceArtifactId}, import_evidence_id)
     where id = ${handoffId}
  `;
}

export async function markRevealed(sql: Sql, handoffId: string): Promise<void> {
  await sql`update handoff set state = 'revealed' where id = ${handoffId} and state = 'issued'`;
}

/**
 * Freezes every handoff on a licence term (there should ordinarily be one, but this does not
 * assume it) and enqueues re-evaluation — ATOMICALLY, in one transaction. An adversarial review
 * found the creator's "request revocation" button only appended an `offer_event`: nothing actually
 * stopped a reveal from proceeding while the request sat unread, and nothing scheduled the engine
 * to notice. Setting `handoff.state = 'revoked'` here is what makes `authorizeReveal()`'s existing
 * `handoff_revoked` denial actually fire — the freeze is a real Boostwire-internal fact (this
 * specific handoff is frozen pending the creator's request), not an unearned claim that the
 * platform itself has confirmed revocation.
 *
 * Runs inside its own transaction unless the caller already provides a transaction-scoped `sql`.
 */
export async function freezeHandoffsForLicenseTerm(
  sql: Sql,
  input: { tenantId: string; licenseTermId: string; licensedAssetId: string; evaluateAsOf: string; reason: string },
): Promise<string[]> {
  return sql.begin(async (tx) => {
    const frozen = await tx<{ id: string }[]>`
      update handoff
         set state = 'revoked'
       where license_term_id = ${input.licenseTermId} and state <> 'revoked'
      returning id
    `;
    if (frozen.length > 0) {
      await writeOutboxEvent(tx as unknown as Sql, {
        tenantId: input.tenantId,
        type: 'authorization.revoked',
        scopeAssetIds: [input.licensedAssetId],
        payload: { reason: input.reason, handoffIds: frozen.map((f) => f.id) },
        evaluateAsOf: input.evaluateAsOf,
      });
    }
    return frozen.map((f) => f.id);
  });
}

export async function storeEvidenceArtifact(
  sql: Sql,
  input: {
    tenantId: string;
    sha256: string;
    filename: string;
    contentType: string;
    byteSize: number;
    uploadedBy: string;
  },
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into evidence_artifact (tenant_id, sha256, filename, content_type, byte_size, uploaded_by)
    values (${input.tenantId}, ${input.sha256}, ${input.filename}, ${input.contentType}, ${input.byteSize}, ${input.uploadedBy})
    on conflict (tenant_id, sha256) do update set filename = excluded.filename
    returning id
  `;
  return row.id;
}

/**
 * Writes the transactional outbox row AND its evaluation job.
 *
 * Two things this function must not do, both found by an adversarial review:
 *
 *  - Write an outbox row without a job. That is a DROPPED event: nothing ever evaluates it, so
 *    after a buyer verifies an import the coverage graph keeps showing the pre-import answer
 *    forever. There is no periodic full sweep to catch it later.
 *  - Swallow the failure. If the event cannot be recorded, the caller's mutation has changed
 *    coverage with nothing scheduled to notice, and silence is the worst possible outcome for a
 *    product whose entire claim is that it keeps watching.
 */
export async function writeOutboxEvent(
  sql: Sql,
  input: { tenantId: string; type: string; scopeAssetIds: string[]; payload: Record<string, unknown>; evaluateAsOf: string },
): Promise<void> {
  const [event] = await sql<{ id: string }[]>`
    insert into outbox_event (tenant_id, type, scope_asset_ids, payload, evaluate_as_of)
    values (
      ${input.tenantId}, ${input.type}, ${sql.array(input.scopeAssetIds)}::uuid[],
      ${jsonbParam(input.payload ?? {})}::text::jsonb, ${input.evaluateAsOf}
    )
    returning id
  `;
  // `returning id` rather than re-reading the newest row: two concurrent writers would otherwise
  // both attach their job to whichever row happened to land last.
  await sql`
    insert into evaluation_job (event_id, tenant_id)
    values (${event.id}, ${input.tenantId})
  `;
}


export function toManifestRow(h: HandoffView, buyerWindow: { start: string | null; end: string | null }): LaunchManifestRow {
  return {
    assetUrl: h.platformUrl,
    creatorHandle: h.creatorHandle,
    destinationLegalEntity: h.destinationLegalEntity,
    // PLURAL: emitting only the first account handed the traffic team an incomplete packet.
    adAccountIds: h.adAccountIds,
    authorizationMethod: h.authorizationMethod ?? 'unknown',
    observedWindowStart: buyerWindow.start,
    observedWindowEnd: buyerWindow.end,
    importStatus: h.importVerifiedAt ? 'verified' : h.state === 'awaiting_verification' ? 'awaiting_verification' : 'not_started',
  };
}
