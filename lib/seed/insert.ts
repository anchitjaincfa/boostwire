/**
 * Loads a generated SeedCorpus into Postgres via postgres.js.
 *
 * CRITICAL (seam guard, lib/db.ts): every jsonb value is bound with `jsonbParam(v)` and the
 * `::text::jsonb` cast — NEVER a bare object bound to a `::jsonb` placeholder, and NEVER a
 * pre-`JSON.stringify`'d string bound to one either. Both silently double-encode under
 * postgres.js. The jsonb-bearing tables (`creative_version.edits`, `compiled_control.
 * constraint_json`, `attestation.normalized_value`, `incident_finding.payload`, `sourced_post.
 * component_scores`) are therefore inserted row-by-row with an explicit cast, never through the
 * bulk array-insert helper used for every other table.
 *
 * ============================================================================================
 * INSERT ORDER — topologically sorted against every FK in db/migrations/0001_core.sql and
 * 0002_workflow.sql. This is NOT incidental ordering; it is load-bearing. An earlier version of
 * this file inserted `observed_ad` before `creative_version` (observed_ad.creative_version_id
 * references creative_version(id)) and the very first seeding run died on an FK violation.
 *
 * DO NOT REORDER WITHOUT RE-CHECKING FKs. The rule: a table may only be inserted once every
 * table it has a non-nullable FK into (and every table a nullable FK into, for cleanliness) has
 * already landed. The order below is one valid topological sort — reading down the list, every
 * row's dependencies are always already in the database:
 *
 *   1. tenant                    (ensureTenant, before everything)
 *   2. app_user                  <- tenant
 *   3. brand                     <- tenant
 *   4. creator                   <- tenant
 *   5. advertiser_destination    <- tenant, brand
 *   6. licensed_asset            <- tenant, creator
 *   7. destination_member        <- advertiser_destination, app_user
 *   8. magic_link                <- tenant, app_user
 *   9. creative_version          <- tenant, licensed_asset (nullable)
 *  10. post_metric_snapshot      <- licensed_asset
 *  11. license_term              <- tenant, licensed_asset, advertiser_destination, creator
 *  12. brief                     <- tenant, brand, advertiser_destination (nullable)
 *  13. license_term_version      <- license_term (self-FK supersedes_id, sorted by version_no)
 *  14. evidence_artifact         <- tenant
 *  15. sourced_post              <- tenant, brief, licensed_asset
 *  16. clause                    <- tenant
 *  17. acceptance_record         <- license_term_version
 *  18. authorization_grant       <- tenant, license_term
 *  19. offer                     <- tenant, sourced_post, creator
 *  20. compiled_control          <- license_term_version, clause
 *  21. import_manifest           <- tenant, advertiser_destination, evidence_artifact
 *  22. handoff                   <- tenant, license_term, advertiser_destination, evidence_artifact (nullable)
 *  23. shortlist                 <- tenant, brief
 *  24. observed_ad               <- tenant, import_manifest, creative_version (nullable)
 *  25. shortlist_item             <- shortlist, sourced_post
 *  26. attestation               <- tenant (subject_id has NO db-level FK; self-FK supersedes_id, two-pass)
 *  27. incident                  <- tenant, app_user (owner_id, nullable)
 *  28. incident_finding          <- incident
 *  29. incident_event            <- incident
 *  30. winddown_task             <- tenant, license_term, app_user (nullable), evidence_artifact (nullable)
 * ============================================================================================
 *
 * `insertCorpus` first clears any existing rows for the corpus's tenant (children before
 * parents — the REVERSE of the order above, since several FKs here are RESTRICT/NO ACTION, not
 * CASCADE, so a bare `delete from tenant` would fail partway through) and then inserts
 * everything inside one transaction, so a reset-and-reseed is atomic: either the whole corpus is
 * live, or none of it is.
 */
import { getSql, jsonbParam } from '@/lib/db';
import { assertDemoTenant, DEMO_TENANT_NAME } from '@/lib/contract/tenant';
import type { SeedCorpus } from './types';

// `sql.begin()` yields a TransactionSql, which is NOT assignable to Sql. Every helper here runs
// inside the seeding transaction, so accept whichever the caller holds.
// NOTE: a UNION of Sql | TransactionSql is NOT callable as a tagged template — their call
// signatures differ, so every `tx\`...\`` becomes "This expression is not callable". Helpers take
// Sql and callers cast the transaction handle once, at the call site.
type Sql = ReturnType<typeof getSql>;
type AnySql = Sql;

/** Wall-clock TTL for seeded magic links — 30 minutes, matching lib/auth.ts#INVITE_TTL_MS. */
const MAGIC_LINK_TTL_MS = 30 * 60 * 1000;

async function clearTenantData(tx: AnySql, tenantId: string): Promise<void> {
  // Orchestration queue tables first. This seed never WRITES evaluation_job/outbox_event rows
  // (that is the live evaluator's job, lib/orchestration/evaluator.ts — owned elsewhere), but a
  // reset must still clear any that are already there: otherwise a pending evaluation_job left
  // over from before the reset references a NOW-DELETED asset id, and then runs against the
  // freshly seeded corpus instead. evaluation_job.event_id references outbox_event(id) — delete
  // the child before the parent even though it happens to be ON DELETE CASCADE, so this does not
  // silently start relying on cascade behavior nothing else in this file does.
  await tx`delete from evaluation_job where tenant_id = ${tenantId}`;
  await tx`delete from outbox_event where tenant_id = ${tenantId}`;

  // Children before parents — the EXACT REVERSE of the insert order documented at the top of
  // this file. Several FKs in db/migrations/0001_core.sql and 0002_workflow.sql are RESTRICT or
  // the Postgres default NO ACTION rather than CASCADE, so a bare `delete from tenant` would
  // fail partway through.
  await tx`delete from winddown_task where tenant_id = ${tenantId}`;
  await tx`delete from incident_event where incident_id in (select id from incident where tenant_id = ${tenantId})`;
  await tx`delete from incident_finding where incident_id in (select id from incident where tenant_id = ${tenantId})`;
  await tx`delete from incident where tenant_id = ${tenantId}`;
  await tx`delete from attestation where tenant_id = ${tenantId}`;
  await tx`delete from shortlist_item where shortlist_id in (select id from shortlist where tenant_id = ${tenantId})`;
  await tx`delete from observed_ad where tenant_id = ${tenantId}`;
  await tx`delete from shortlist where tenant_id = ${tenantId}`;
  await tx`delete from handoff where tenant_id = ${tenantId}`;
  await tx`delete from import_manifest where tenant_id = ${tenantId}`;
  await tx`delete from compiled_control where tenant_id = ${tenantId}`;
  await tx`delete from offer where tenant_id = ${tenantId}`;
  await tx`delete from authorization_grant where tenant_id = ${tenantId}`;
  await tx`delete from acceptance_record where tenant_id = ${tenantId}`;
  await tx`delete from clause where tenant_id = ${tenantId}`;
  await tx`delete from sourced_post where tenant_id = ${tenantId}`;
  await tx`delete from evidence_artifact where tenant_id = ${tenantId}`;
  await tx`delete from license_term_version where tenant_id = ${tenantId}`;
  await tx`delete from brief where tenant_id = ${tenantId}`;
  await tx`delete from license_term where tenant_id = ${tenantId}`;
  await tx`delete from post_metric_snapshot where licensed_asset_id in (select id from licensed_asset where tenant_id = ${tenantId})`;
  await tx`delete from creative_version where tenant_id = ${tenantId}`;
  await tx`delete from magic_link where tenant_id = ${tenantId}`;
  await tx`delete from destination_member where destination_id in (select id from advertiser_destination where tenant_id = ${tenantId})`;
  await tx`delete from licensed_asset where tenant_id = ${tenantId}`;
  await tx`delete from advertiser_destination where tenant_id = ${tenantId}`;
  await tx`delete from creator where tenant_id = ${tenantId}`;
  await tx`delete from brand where tenant_id = ${tenantId}`;
  await tx`delete from app_user where tenant_id = ${tenantId}`;
}

async function ensureTenant(tx: AnySql, tenantId: string, slug: string): Promise<void> {
  await tx`
    insert into tenant (id, slug, name)
    values (${tenantId}, ${slug}, ${DEMO_TENANT_NAME})
    on conflict (id) do update set slug = excluded.slug
  `;
}

export async function insertCorpus(corpus: SeedCorpus): Promise<void> {
  // Fail LEGIBLY. `app_user` has unique (tenant_id, email); hitting it surfaces as an opaque
  // Postgres constraint violation that says nothing about WHICH identities collided.
  const seenEmails = new Map<string, string>();
  for (const u of corpus.appUsers) {
    const prior = seenEmails.get(u.email);
    if (prior) {
      throw new Error(
        `duplicate app_user email in the generated corpus: "${u.email}" is used by both ` +
          `"${prior}" and "${u.display_name}". Portal identities must be unique even where ` +
          `contact addresses are deliberately shared.`,
      );
    }
    seenEmails.set(u.email, u.display_name);
  }
  const seenHandles = new Map<string, string>();
  for (const c of corpus.creators) {
    const prior = seenHandles.get(c.handle);
    if (prior) {
      throw new Error(
        `duplicate creator handle in the generated corpus: "${c.handle}" is used by both ` +
          `"${prior}" and "${c.display_name}". Near-duplicate personas must be visually similar, ` +
          `not identical — creator has unique (tenant_id, handle).`,
      );
    }
    seenHandles.set(c.handle, c.display_name);
  }

  const sql = getSql();

  await sql.begin(async (tx) => {
    await ensureTenant(tx as unknown as Sql, corpus.tenant.id, corpus.tenant.slug);
    await clearTenantData(tx as unknown as Sql, corpus.tenant.id);

    // 2-4 --------------------------------------------------------------------------------------
    if (corpus.appUsers.length) {
      await tx`insert into app_user ${tx(corpus.appUsers, 'id', 'tenant_id', 'email', 'display_name', 'role', 'password_hash', 'created_at')}`;
    }
    if (corpus.brands.length) {
      await tx`insert into brand ${tx(corpus.brands, 'id', 'tenant_id', 'name', 'legal_entity', 'category', 'created_at')}`;
    }
    if (corpus.creators.length) {
      await tx`insert into creator ${tx(corpus.creators, 'id', 'tenant_id', 'handle', 'display_name', 'followers', 'baseline_er', 'locale', 'timezone', 'category', 'is_minor', 'email', 'created_at')}`;
    }
    // 5 ----------------------------------------------------------------------------------------
    if (corpus.destinations.length) {
      await tx`insert into advertiser_destination ${tx(corpus.destinations, 'id', 'tenant_id', 'brand_id', 'legal_entity', 'business_center_id', 'ad_account_ids', 'countries', 'agency_of_record', 'created_at')}`;
    }
    // 6 ----------------------------------------------------------------------------------------
    if (corpus.licensedAssets.length) {
      await tx`insert into licensed_asset ${tx(corpus.licensedAssets, 'id', 'tenant_id', 'creator_id', 'platform', 'platform_url', 'caption', 'posted_at', 'duration_s', 'music_source', 'features_minor', 'created_at')}`;
    }
    // 7 ----------------------------------------------------------------------------------------
    if (corpus.destinationMembers.length) {
      await tx`insert into destination_member ${tx(corpus.destinationMembers, 'destination_id', 'user_id', 'added_at')}`;
    }
    // 8 -- magic_link: expires_at is resolved to a REAL wall-clock instant HERE, at insert time —
    // never from `demoNow`. generate() itself stays a pure function of (demoNow, seed) (its
    // in-memory expires_at is a deterministic placeholder), but the row that actually lands in
    // Postgres must expire on wall time, exactly like lib/auth.ts#INVITE_TTL_MS, so that
    // advancing the demo clock in the time-travel simulator can never expire an auth token.
    if (corpus.magicLinks.length) {
      const wallExpiry = new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString();
      const rows = corpus.magicLinks.map((m) => ({ ...m, expires_at: wallExpiry }));
      await tx`insert into magic_link ${tx(rows, 'id', 'tenant_id', 'user_id', 'token_hash', 'purpose', 'consumed_at', 'expires_at', 'created_at')}`;
    }
    // 9 -- jsonb: edits ---------------------------------------------------------------------
    if (corpus.creativeVersions.length) {
      await Promise.all(
        corpus.creativeVersions.map(
          (c) => tx`
            insert into creative_version (id, tenant_id, licensed_asset_id, observed_label, edits, created_at)
            values (${c.id}, ${c.tenant_id}, ${c.licensed_asset_id}, ${c.observed_label}, ${jsonbParam(c.edits)}::text::jsonb, ${c.created_at})
          `,
        ),
      );
    }
    // 10 ---------------------------------------------------------------------------------------
    if (corpus.metricSnapshots.length) {
      await tx`insert into post_metric_snapshot ${tx(corpus.metricSnapshots, 'id', 'licensed_asset_id', 'observed_at', 'views', 'likes', 'comments', 'shares', 'saves', 'is_correction')}`;
    }
    // 11 ---------------------------------------------------------------------------------------
    if (corpus.licenseTerms.length) {
      await tx`insert into license_term ${tx(corpus.licenseTerms, 'id', 'tenant_id', 'licensed_asset_id', 'destination_id', 'creator_id', 'created_at')}`;
    }
    // 12 ---------------------------------------------------------------------------------------
    if (corpus.briefs.length) {
      await tx`insert into brief ${tx(corpus.briefs, 'id', 'tenant_id', 'brand_id', 'destination_id', 'name', 'product_sku', 'objective', 'kpi', 'target_geos', 'budget_usd', 'flight_start', 'flight_end', 'landing_url', 'cta', 'permitted_claims', 'forbidden_themes', 'competitor_terms', 'target_cpa_usd', 'status', 'created_at')}`;
    }
    // 13 ---------------------------------------------------------------------------------------
    if (corpus.licenseTermVersions.length) {
      // v1 rows (supersedes_id IS NULL) must land before any v2+ row that supersedes them.
      const sorted = corpus.licenseTermVersions.slice().sort((a, b) => a.version_no - b.version_no);
      await tx`insert into license_term_version ${tx(sorted, 'id', 'tenant_id', 'license_term_id', 'version_no', 'start_trigger', 'window_start', 'window_end', 'end_inclusive', 'controlling_timezone', 'contract_terminated_at', 'price_usd', 'effective_from', 'supersedes_id', 'created_at')}`;
    }
    // 14 ---------------------------------------------------------------------------------------
    if (corpus.evidenceArtifacts.length) {
      await tx`insert into evidence_artifact ${tx(corpus.evidenceArtifacts, 'id', 'tenant_id', 'sha256', 'filename', 'content_type', 'byte_size', 'uploaded_by', 'uploaded_at')}`;
    }
    // 15 -- jsonb: component_scores -----------------------------------------------------------
    if (corpus.sourcedPosts.length) {
      await Promise.all(
        corpus.sourcedPosts.map(
          (s) => tx`
            insert into sourced_post (id, tenant_id, brief_id, licensed_asset_id, priority_points, component_scores, stage, sourced_at)
            values (${s.id}, ${s.tenant_id}, ${s.brief_id}, ${s.licensed_asset_id}, ${s.priority_points}, ${jsonbParam(s.component_scores)}::text::jsonb, ${s.stage}, ${s.sourced_at})
          `,
        ),
      );
    }
    // 16 ---------------------------------------------------------------------------------------
    if (corpus.clauses.length) {
      // `clause_version_id` is CONTENT-ADDRESSED: sha256(clause number + text). Two deals carrying
      // identical clause text therefore produce the SAME row by design — that is the point of
      // content addressing, not a collision. Deduplicate before inserting.
      const uniqueClauses = [...new Map(corpus.clauses.map((c) => [c.clause_version_id, c])).values()];
      await tx`insert into clause ${tx(uniqueClauses, 'clause_version_id', 'tenant_id', 'clause_number', 'text')}`;
    }
    // 17 ---------------------------------------------------------------------------------------
    if (corpus.acceptanceRecords.length) {
      await tx`insert into acceptance_record ${tx(corpus.acceptanceRecords, 'id', 'tenant_id', 'license_term_version_id', 'party', 'typed_name', 'content_hash', 'accepted_at', 'ip_hash')}`;
    }
    // 18 ---------------------------------------------------------------------------------------
    if (corpus.authorizationGrants.length) {
      // credentialPlain is NOT a DB column — map it to credential_ciphertext/credential_key_version.
      // credential_key_version is ALWAYS null for seeded rows, regardless of whether a credential
      // is present: another workstream is adding real AES-256-GCM envelope encryption, keyed by
      // credential_key_version. Seeded credentials are never actually encrypted — they are the
      // literal DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-nnnn placeholder stored as plain UTF-8 bytes
      // (see lib/contract/tenant.ts#demoCredential) — so credential_key_version = NULL is the
      // marker the decrypt path uses to recognise "unencrypted demo placeholder, never a real
      // code" and skip decryption rather than trying to AES-decrypt plaintext.
      const rows = corpus.authorizationGrants.map((a) => ({
        id: a.id, tenant_id: a.tenant_id, license_term_id: a.license_term_id, method: a.method,
        credential_ciphertext: a.credentialPlain ? Buffer.from(a.credentialPlain, 'utf8') : null,
        credential_key_version: null,
        platform_revoked_at: a.platform_revoked_at, created_at: a.created_at,
      }));
      await tx`insert into authorization_grant ${tx(rows, 'id', 'tenant_id', 'license_term_id', 'method', 'credential_ciphertext', 'credential_key_version', 'platform_revoked_at', 'created_at')}`;
    }
    // 19 ---------------------------------------------------------------------------------------
    if (corpus.offers.length) {
      await tx`insert into offer ${tx(corpus.offers, 'id', 'tenant_id', 'sourced_post_id', 'creator_id', 'creator_ask_usd', 'brand_price_usd', 'duration_days', 'exclusivity', 'state', 'expires_at', 'created_at')}`;
    }
    // 20 -- jsonb: constraint_json -------------------------------------------------------------
    if (corpus.compiledControls.length) {
      await Promise.all(
        // `obligation_instance_id` is derived from (licenseTermId, constraint semantics), so the
        // same control compiled twice is the same obligation. Same reasoning as clauses above.
        [...new Map(corpus.compiledControls.map((c) => [c.obligation_instance_id, c])).values()].map(
          (c) => tx`
            insert into compiled_control (obligation_instance_id, tenant_id, license_term_version_id, constraint_json, source_clause_version_id, created_at)
            values (${c.obligation_instance_id}, ${c.tenant_id}, ${c.license_term_version_id}, ${jsonbParam(c.constraint_json)}::text::jsonb, ${c.source_clause_version_id}, ${c.created_at})
          `,
        ),
      );
    }
    // 21 ---------------------------------------------------------------------------------------
    if (corpus.importManifests.length) {
      await tx`insert into import_manifest ${tx(corpus.importManifests, 'id', 'tenant_id', 'destination_id', 'artifact_id', 'dialect', 'row_count', 'committed_at')}`;
    }
    // 22 ---------------------------------------------------------------------------------------
    if (corpus.handoffs.length) {
      await tx`insert into handoff ${tx(corpus.handoffs, 'id', 'tenant_id', 'license_term_id', 'destination_id', 'state', 'import_verified_at', 'import_evidence_id', 'created_at')}`;
    }
    // 23 ---------------------------------------------------------------------------------------
    if (corpus.shortlists.length) {
      await tx`insert into shortlist ${tx(corpus.shortlists, 'id', 'tenant_id', 'brief_id', 'token_hash', 'title', 'note', 'created_at', 'expires_at')}`;
    }
    // 24 -- MUST be after creative_version (step 9) and import_manifest (step 21) --------------
    if (corpus.observedAds.length) {
      await tx`insert into observed_ad ${tx(corpus.observedAds, 'id', 'tenant_id', 'manifest_id', 'ad_account_id', 'campaign_id', 'ad_group_id', 'ad_id', 'creative_version_id', 'status', 'first_delivered_at', 'last_delivered_at', 'spend_usd', 'impressions', 'clicks', 'conversions')}`;
    }
    // 25 ---------------------------------------------------------------------------------------
    if (corpus.shortlistItems.length) {
      await tx`insert into shortlist_item ${tx(corpus.shortlistItems, 'shortlist_id', 'sourced_post_id', 'position')}`;
    }
    // 26 -- jsonb: normalized_value ------------------------------------------------------------
    if (corpus.attestations.length) {
      // supersedes_id is a self-FK: insert non-superseding rows first, then the rest — every
      // supersession chain in this corpus is exactly one level deep, so two passes suffice.
      const first = corpus.attestations.filter((a) => a.supersedes_id === null);
      const rest = corpus.attestations.filter((a) => a.supersedes_id !== null);
      for (const batch of [first, rest]) {
        if (!batch.length) continue;
        await Promise.all(
          batch.map(
            (a) => tx`
              insert into attestation (id, tenant_id, subject_type, subject_id, claim_key, normalized_value, attesting_party, attestor_id, recorded_by_actor_id, method, evidence_ref, observed_at, recorded_at, supersedes_id, revoked_at)
              values (${a.id}, ${a.tenant_id}, ${a.subject_type}, ${a.subject_id}, ${a.claim_key}, ${jsonbParam(a.normalized_value)}::text::jsonb, ${a.attesting_party}, ${a.attestor_id}, ${a.recorded_by_actor_id}, ${a.method}, ${a.evidence_ref}, ${a.observed_at}, ${a.recorded_at}, ${a.supersedes_id}, ${a.revoked_at})
            `,
          ),
        );
      }
    }
    // 27 ---------------------------------------------------------------------------------------
    if (corpus.incidents.length) {
      await tx`insert into incident ${tx(corpus.incidents, 'id', 'tenant_id', 'fingerprint', 'root_cause_code', 'severity', 'state', 'owner_id', 'title', 'opened_at', 'safe_through', 'runbook_deadline', 'exposure_predicates', 'suppressed_until', 'suppression_reason', 'resolved_at', 'governed_subject_type', 'governed_subject_id')}`;
    }
    // 28 -- jsonb: payload -----------------------------------------------------------------
    if (corpus.incidentFindings.length) {
      await Promise.all(
        corpus.incidentFindings.map(
          (f) => tx`
            insert into incident_finding (id, incident_id, detector_id, summary, payload, observed_at)
            values (${f.id}, ${f.incident_id}, ${f.detector_id}, ${f.summary}, ${jsonbParam(f.payload)}::text::jsonb, ${f.observed_at})
          `,
        ),
      );
    }
    // 29 ---------------------------------------------------------------------------------------
    if (corpus.incidentEvents.length) {
      await tx`insert into incident_event ${tx(corpus.incidentEvents, 'id', 'incident_id', 'kind', 'actor', 'at', 'evidence_ref', 'note')}`;
    }
    // 30 ---------------------------------------------------------------------------------------
    if (corpus.winddownTasks.length) {
      await tx`insert into winddown_task ${tx(corpus.winddownTasks, 'id', 'tenant_id', 'license_term_id', 'owner_id', 'due_at', 'acknowledged_at', 'proof_artifact_id', 'closed_at')}`;
    }
  });

  await assertDemoTenant(async (id) => {
    const rows = await sql<{ id: string; slug: string }[]>`select id, slug from tenant where id = ${id}`;
    return rows[0] ?? null;
  });

  await assertSeedIntegrity(sql, corpus.tenant.id);
}

/**
 * Post-insert sanity check — a cheap query against what was ACTUALLY written, not just what the
 * in-memory corpus intended. Catches a class of bug the in-memory invariant tests structurally
 * cannot: a mapping mistake in insert.ts itself (wrong/omitted column) between a row that was
 * correct in `generate()`'s output and what actually landed in Postgres. Failing loudly here
 * beats discovering it in the UI.
 */
async function assertSeedIntegrity(sql: Sql, tenantId: string): Promise<void> {
  const [scope] = await sql<{ n: number }[]>`
    select count(*)::int as n from incident
     where tenant_id = ${tenantId}
       and (governed_subject_type is null or governed_subject_id is null)
  `;
  if ((scope?.n ?? 0) > 0) {
    throw new Error(
      `seed integrity: ${scope!.n} incident row(s) for tenant ${tenantId} are missing governed_subject_type/governed_subject_id ` +
        `(db/migrations/0005_incident_scope.sql) — the handoff credential blocker cannot see these and would release a credential it should withhold.`,
    );
  }

  const [staleQueue] = await sql<{ n: number }[]>`
    select
      (select count(*)::int from evaluation_job where tenant_id = ${tenantId}) +
      (select count(*)::int from outbox_event where tenant_id = ${tenantId}) as n
  `;
  if ((staleQueue?.n ?? 0) > 0) {
    throw new Error(
      `seed integrity: ${staleQueue!.n} stale evaluation_job/outbox_event row(s) remain for tenant ${tenantId} after clearTenantData — ` +
        `a pending job may reference a deleted asset id and run against the freshly seeded corpus.`,
    );
  }

  const [dupDetector] = await sql<{ n: number }[]>`
    select count(*)::int as n from (
      select incident_id, detector_id, count(*) as c
        from incident_finding
        where incident_id in (select id from incident where tenant_id = ${tenantId})
        group by incident_id, detector_id
        having count(*) > 1
    ) dupes
  `;
  if ((dupDetector?.n ?? 0) > 0) {
    throw new Error(
      `seed integrity: ${dupDetector!.n} incident(s) for tenant ${tenantId} have two or more incident_finding rows sharing a detector_id — ` +
        `this would have violated unique(incident_id, detector_id) at insert time; something is bypassing that constraint.`,
    );
  }
}

/** Convenience: generate and insert in one call. Kept separate from `generate()` so a caller
 * that only wants the in-memory corpus (e.g. the invariant tests) never touches the database. */
export async function seedDatabase(demoNow: string, seed: number): Promise<SeedCorpus> {
  const { generate } = await import('./generate');
  const corpus = generate(demoNow, seed);
  await insertCorpus(corpus);
  return corpus;
}
