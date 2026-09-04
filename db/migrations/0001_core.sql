-- Boostwire core schema.
--
-- Design notes that are NOT incidental:
--
--  * Three clocks are three separate concepts and are never derived from one another:
--      license_term (agreement)  |  authorization (platform, ATTESTED)  |  observed delivery.
--  * There is no `evidence_grade` column anywhere. Grades conflate who attested, whether they
--    agree, and how fresh each is; they are computed at read time from atomic attestations.
--  * Attestations are BITEMPORAL: observed_at (when the fact allegedly held) and recorded_at
--    (when Boostwire learned it). Without this, a screenshot uploaded next week silently rewrites
--    what Boostwire "knew" yesterday.
--  * audit_event is append-only, enforced by revoking UPDATE/DELETE from the app role. A hash
--    chain inside the same mutable database would be theatre.

-- `extensions` is on the path because Supabase installs pgcrypto there. gen_random_uuid() is
-- built into Postgres 13+, so no CREATE EXTENSION is needed — and the app role could not run one.
set search_path = boostwire, public, extensions;

-- ---------------------------------------------------------------------------
-- Tenancy. ONE demo tenant id, generated into both SQL and TypeScript.
-- Seam guard: "W0 exports a TS UUID, W8's SQL seed hardcodes a different UUID, and W4/W6 use a
-- slug such as `demo`. Everything exists, but every query returns zero rows."
-- ---------------------------------------------------------------------------
create table if not exists tenant (
  id            uuid primary key,
  slug          text not null unique,
  name          text not null,
  -- Demo clock offset from wall time, in milliseconds. The time-travel simulator moves this.
  demo_clock_offset_ms bigint not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists app_user (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  email         text not null,
  display_name  text not null,
  role          text not null check (role in ('admin','operator','creator','buyer')),
  password_hash text,
  created_at    timestamptz not null default now(),
  unique (tenant_id, email)
);

-- ---------------------------------------------------------------------------
-- Commercial parties
-- ---------------------------------------------------------------------------
create table if not exists brand (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  name          text not null,
  legal_entity  text not null,
  category      text not null,
  created_at    timestamptz not null default now()
);

-- A code is issued TO A DESTINATION, never to "the brand" as a vague noun.
create table if not exists advertiser_destination (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenant(id) on delete cascade,
  brand_id           uuid not null references brand(id) on delete cascade,
  legal_entity       text not null,
  business_center_id text not null,
  -- Platform ids are TEXT. TikTok ad-group ids are 19 digits and lose precision as JS numbers.
  ad_account_ids     text[] not null default '{}',
  countries          text[] not null default '{}',
  agency_of_record   text,
  created_at         timestamptz not null default now()
);

create table if not exists creator (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  handle        text not null,
  display_name  text not null,
  followers     bigint not null default 0,
  baseline_er   numeric(6,4) not null default 0,
  locale        text not null default 'en-US',
  timezone      text not null default 'America/Los_Angeles',
  category      text,
  is_minor      boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (tenant_id, handle)
);

-- ---------------------------------------------------------------------------
-- Assets and creative lineage.
-- Codex round 4 Q2: without the licensed_asset -> observed_creative_version distinction,
-- Boostwire could "prove" an ad running post B is covered by an authorization for post A.
-- ---------------------------------------------------------------------------
create table if not exists licensed_asset (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  creator_id    uuid not null references creator(id) on delete cascade,
  platform      text not null check (platform in ('tiktok','instagram','youtube')),
  platform_url  text not null,
  caption       text not null default '',
  posted_at     timestamptz not null,
  duration_s    integer,
  music_source  text check (music_source in ('commercial_library','general_library','original','third_party')),
  features_minor boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists creative_version (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  licensed_asset_id uuid references licensed_asset(id) on delete set null, -- NULL => lineage unknown
  observed_label    text not null,
  edits             jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now()
);

create table if not exists post_metric_snapshot (
  id                uuid primary key default gen_random_uuid(),
  licensed_asset_id uuid not null references licensed_asset(id) on delete cascade,
  observed_at       timestamptz not null,
  views             bigint, likes bigint, comments bigint, shares bigint, saves bigint,
  is_correction     boolean not null default false
);
create index if not exists idx_metric_asset_time on post_metric_snapshot(licensed_asset_id, observed_at);

-- ---------------------------------------------------------------------------
-- Licensing. license_term_version is IMMUTABLE — an amendment writes a NEW version.
-- ---------------------------------------------------------------------------
create table if not exists license_term (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  licensed_asset_id uuid not null references licensed_asset(id) on delete cascade,
  destination_id    uuid not null references advertiser_destination(id) on delete restrict,
  creator_id        uuid not null references creator(id) on delete restrict,
  created_at        timestamptz not null default now()
);

create table if not exists license_term_version (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null,
  license_term_id   uuid not null references license_term(id) on delete cascade,
  version_no        integer not null,
  -- The three window fields that produce different answers if conflated.
  start_trigger     text not null check (start_trigger in ('signature','fixed_date','import_verified','first_impression')),
  window_start      text not null,           -- written form; may be a bare date
  window_end        text not null,
  end_inclusive     boolean not null,
  controlling_timezone text not null,
  -- Platform revocation and contractual termination are SEPARATE facts.
  contract_terminated_at timestamptz,
  price_usd         numeric(12,2) not null default 0,
  effective_from    timestamptz not null,
  supersedes_id     uuid references license_term_version(id),
  created_at        timestamptz not null default now(),
  unique (license_term_id, version_no)
);

create table if not exists clause (
  clause_version_id text primary key,        -- sha256(clauseNumber + text): content-addressed
  tenant_id         uuid not null,
  clause_number     text not null,
  text              text not null
);

create table if not exists compiled_control (
  obligation_instance_id  text primary key,  -- stable across non-semantic clause edits
  tenant_id               uuid not null,
  license_term_version_id uuid not null references license_term_version(id) on delete cascade,
  constraint_json         jsonb not null,
  source_clause_version_id text not null references clause(clause_version_id),
  created_at              timestamptz not null default now()
);

create table if not exists acceptance_record (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null,
  license_term_version_id uuid not null references license_term_version(id) on delete cascade,
  party             text not null check (party in ('creator','buyer')),
  typed_name        text not null,
  content_hash      text not null,           -- sha256 of the exact terms accepted
  accepted_at       timestamptz not null,
  ip_hash           text,
  unique (license_term_version_id, party)
);

-- ---------------------------------------------------------------------------
-- Authorization. Not every grant is a code -> `credential` is NULLABLE.
-- ---------------------------------------------------------------------------
create table if not exists authorization_grant (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  license_term_id   uuid not null references license_term(id) on delete cascade,
  method            text not null check (method in ('spark_code','video_request','account_level','off_platform','direct_sync')),
  -- Encrypted at rest. Seed values are literal 'DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-<n>'.
  credential_ciphertext bytea,
  credential_key_version integer,
  platform_revoked_at timestamptz,           -- NOT the same as contract_terminated_at
  created_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Evidence. Atomic, bitemporal, per-party. There is deliberately no grade column.
-- ---------------------------------------------------------------------------
create table if not exists attestation (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenant(id) on delete cascade,
  subject_type        text not null,
  subject_id          uuid not null,
  claim_key           text not null,
  normalized_value    jsonb not null,
  attesting_party     text not null check (attesting_party in ('creator','buyer')),
  attestor_id         text not null,
  recorded_by_actor_id text not null,
  method              text not null check (method in ('typed_attestation','csv_import','screenshot','document')),
  evidence_ref        text,
  observed_at         timestamptz not null,  -- VALID time: freshness is measured from this
  recorded_at         timestamptz not null,  -- KNOWN time
  supersedes_id       uuid references attestation(id),
  revoked_at          timestamptz
);
create index if not exists idx_attestation_subject on attestation(tenant_id, subject_type, subject_id, claim_key, observed_at desc);

-- Evidence artefacts. Hash is of the ORIGINAL RAW BYTES, before any parsing or normalization.
create table if not exists evidence_artifact (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  sha256        text not null,
  filename      text not null,
  content_type  text not null,
  byte_size     bigint not null,
  uploaded_by   text not null,
  uploaded_at   timestamptz not null default now(),
  unique (tenant_id, sha256)
);

-- ---------------------------------------------------------------------------
-- Observed reality, imported from Ads Manager exports.
-- ---------------------------------------------------------------------------
create table if not exists import_manifest (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  destination_id    uuid not null references advertiser_destination(id) on delete cascade,
  artifact_id       uuid not null references evidence_artifact(id) on delete restrict,
  dialect           text not null,
  row_count         integer not null,
  committed_at      timestamptz not null default now()
);

create table if not exists observed_ad (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenant(id) on delete cascade,
  manifest_id         uuid not null references import_manifest(id) on delete cascade,
  -- Canonical id vocabulary. All TEXT. Never `adSetId`, never `accountId`.
  ad_account_id       text not null,
  campaign_id         text not null,
  ad_group_id         text not null,
  ad_id               text not null,
  creative_version_id uuid references creative_version(id) on delete set null,
  status              text not null check (status in ('active','paused','ended','deleted','rejected','unknown')),
  first_delivered_at  timestamptz,
  last_delivered_at   timestamptz,
  spend_usd           numeric(12,2) not null default 0,
  impressions         bigint not null default 0,
  clicks              bigint not null default 0,
  conversions         bigint not null default 0,
  constraint clicks_le_impressions check (clicks <= impressions),
  constraint conversions_le_clicks check (conversions <= clicks)
);
create index if not exists idx_observed_ad_key on observed_ad(tenant_id, ad_account_id, campaign_id, ad_group_id, ad_id);

-- ---------------------------------------------------------------------------
-- Incidents. One root cause, many findings, deduped by fingerprint.
-- ---------------------------------------------------------------------------
create table if not exists incident (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  fingerprint       text not null,
  root_cause_code   text not null,
  severity          text not null check (severity in ('SEV_0','SEV_1','SEV_2','SEV_3')),
  state             text not null check (state in ('new','acknowledged','assigned','in_remediation','waiting_external','mitigated_awaiting_proof','resolved','reopened')),
  owner_id          uuid references app_user(id),
  title             text not null,
  opened_at         timestamptz not null default now(),
  safe_through      timestamptz,
  runbook_deadline  timestamptz,
  exposure_predicates text[] not null default '{}',
  suppressed_until  timestamptz,
  suppression_reason text,
  resolved_at       timestamptz,
  unique (tenant_id, fingerprint)
);

create table if not exists incident_finding (
  id            uuid primary key default gen_random_uuid(),
  incident_id   uuid not null references incident(id) on delete cascade,
  detector_id   text not null,
  summary       text not null,
  payload       jsonb not null default '{}'::jsonb,
  observed_at   timestamptz not null,
  unique (incident_id, detector_id)
);

create table if not exists incident_event (
  id            uuid primary key default gen_random_uuid(),
  incident_id   uuid not null references incident(id) on delete cascade,
  kind          text not null,
  actor         text not null,
  at            timestamptz not null default now(),
  evidence_ref  text,
  note          text
);

create table if not exists notification_delivery (
  id            uuid primary key default gen_random_uuid(),
  incident_id   uuid not null references incident(id) on delete cascade,
  reason        text not null check (reason in ('severity_escalated','scope_expanded','deadline_missed','reopened')),
  at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Wind-down. A code cannot be deleted on TikTok until every consuming ad is deleted,
-- so "paused" is not "wound down" and "ended" is not "deleted".
-- ---------------------------------------------------------------------------
create table if not exists winddown_task (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  license_term_id   uuid not null references license_term(id) on delete cascade,
  owner_id          uuid references app_user(id),
  due_at            timestamptz not null,
  acknowledged_at   timestamptz,
  proof_artifact_id uuid references evidence_artifact(id),
  closed_at         timestamptz
);

-- ---------------------------------------------------------------------------
-- Orchestration: transactional outbox + evaluation jobs.
-- ---------------------------------------------------------------------------
create table if not exists outbox_event (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  type            text not null,
  scope_asset_ids uuid[] not null default '{}',
  payload         jsonb not null default '{}'::jsonb,
  evaluate_as_of  timestamptz not null,
  created_at      timestamptz not null default now()
);

create table if not exists evaluation_job (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references outbox_event(id) on delete cascade,
  tenant_id     uuid not null references tenant(id) on delete cascade,
  state         text not null default 'pending' check (state in ('pending','claimed','succeeded','failed','dead_letter')),
  attempts      integer not null default 0,
  max_attempts  integer not null default 5,
  claimed_until timestamptz,                -- WALL clock: advancing demo time must not expire leases
  last_error    text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_job_pending on evaluation_job(state, created_at) where state in ('pending','failed');

-- ---------------------------------------------------------------------------
-- Credential reveal audit + append-only audit log.
-- ---------------------------------------------------------------------------
create table if not exists credential_reveal (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  authorization_id uuid not null references authorization_grant(id) on delete cascade,
  destination_id  uuid not null references advertiser_destination(id) on delete cascade,
  revealed_to     uuid not null references app_user(id),
  revealed_at     timestamptz not null default now(),
  step_up_ok      boolean not null,
  reason          text
);

create table if not exists audit_event (
  id          bigserial primary key,
  tenant_id   uuid not null,
  actor       text not null,
  action      text not null,
  subject     text not null,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);

-- Append-only, enforced at the database rather than claimed in a README.
revoke update, delete on audit_event from public;
