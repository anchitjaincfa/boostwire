-- Boostwire: sessions, access control, sourcing/commercial workflow, and the public shortlist.

set search_path = boostwire, public;

-- ---------------------------------------------------------------------------
-- Sessions and access. All expiries here run on the WALL clock: advancing the
-- demo clock in the time-travel simulator must never expire a session or an invite.
-- ---------------------------------------------------------------------------
create table if not exists session (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  user_id       uuid not null references app_user(id) on delete cascade,
  -- Tokens are stored HASHED, so a database read never yields a usable token.
  token_hash    text not null unique,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  -- Step-up authorises ONE reveal, not a session; short-lived and separately tracked.
  step_up_at    timestamptz
);

create table if not exists magic_link (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  user_id       uuid not null references app_user(id) on delete cascade,
  token_hash    text not null unique,
  purpose       text not null check (purpose in ('creator_offer','buyer_handoff','login')),
  -- Single use: a forwarded invite that has already been consumed grants nothing.
  consumed_at   timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now()
);

-- Membership is what makes a forwarded handoff link worthless.
create table if not exists destination_member (
  destination_id uuid not null references advertiser_destination(id) on delete cascade,
  user_id        uuid not null references app_user(id) on delete cascade,
  added_at       timestamptz not null default now(),
  primary key (destination_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Commercial workflow
-- ---------------------------------------------------------------------------
create table if not exists brand_contact (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenant(id) on delete cascade,
  brand_id    uuid not null references brand(id) on delete cascade,
  name        text not null,
  email       text not null,
  role        text not null check (role in ('media_buyer','brand_manager','agency','legal'))
);

-- A brief is the ROOT object: sourcing without one is backwards.
create table if not exists brief (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  brand_id        uuid not null references brand(id) on delete cascade,
  destination_id  uuid references advertiser_destination(id) on delete set null,
  name            text not null,
  product_sku     text,
  objective       text not null check (objective in ('awareness','traffic','conversions','app_installs','retention')),
  kpi             text,
  target_geos     text[] not null default '{}',
  budget_usd      numeric(12,2),
  flight_start    date,
  flight_end      date,
  landing_url     text,
  cta             text,
  permitted_claims  text[] not null default '{}',
  forbidden_themes  text[] not null default '{}',
  competitor_terms  text[] not null default '{}',
  target_cpa_usd  numeric(12,2),
  status          text not null default 'active' check (status in ('draft','active','paused','closed')),
  created_at      timestamptz not null default now()
);

create table if not exists sourced_post (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  brief_id          uuid not null references brief(id) on delete cascade,
  licensed_asset_id uuid not null references licensed_asset(id) on delete cascade,
  -- "priority points", NOT a predictive 0-100 score. Components are stored separately so the UI
  -- can sort by each one independently instead of implying they trade off identically.
  priority_points   integer not null default 0,
  component_scores  jsonb not null default '{}'::jsonb,
  stage             text not null default 'sourced'
                    check (stage in ('sourced','screening','offered','accepted','rejected','abandoned','licensed','expired')),
  sourced_at        timestamptz not null default now(),
  unique (brief_id, licensed_asset_id)
);

-- Rules PROPOSE checklist items; a human DISPOSITIONS each one with evidence.
-- The engine never returns a compliance verdict of its own.
create table if not exists screening_item (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  sourced_post_id uuid not null references sourced_post(id) on delete cascade,
  rule_id         text not null,
  rule_version    integer not null default 1,
  category        text not null,
  prompt          text not null,
  blocking        boolean not null default false,
  disposition     text check (disposition in ('cleared','accepted_risk','blocked')),
  disposition_note text,
  dispositioned_by uuid references app_user(id),
  dispositioned_at timestamptz,
  unique (sourced_post_id, rule_id, rule_version)
);

create table if not exists offer (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  sourced_post_id uuid not null references sourced_post(id) on delete cascade,
  creator_id      uuid not null references creator(id) on delete cascade,
  -- creator ask -> broker margin -> brand price. Stored plainly; no four-way margin engine.
  creator_ask_usd numeric(12,2),
  brand_price_usd numeric(12,2),
  duration_days   integer not null check (duration_days in (7,30,60,365)),
  exclusivity     text not null default 'none' check (exclusivity in ('none','category','total')),
  state           text not null default 'draft'
                  check (state in ('draft','sent','countered','accepted','declined','expired','withdrawn')),
  expires_at      timestamptz,
  created_at      timestamptz not null default now()
);

create table if not exists offer_event (
  id          uuid primary key default gen_random_uuid(),
  offer_id    uuid not null references offer(id) on delete cascade,
  kind        text not null,
  actor       text not null,
  amount_usd  numeric(12,2),
  note        text,
  at          timestamptz not null default now()
);

create table if not exists payout (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  creator_id      uuid not null references creator(id) on delete cascade,
  license_term_id uuid not null references license_term(id) on delete cascade,
  amount_usd      numeric(12,2) not null,
  -- Funds are HELD PENDING VERIFICATION. This is not escrow; no regulated provider is involved.
  state           text not null default 'pending'
                  check (state in ('pending','held_pending_verification','approved','paid','cancelled')),
  -- A flag, NOT a computed filing obligation: that depends on payer, payee, entity type,
  -- country, payment rail and the current tax year.
  tax_review_required boolean not null default false,
  tax_form_on_file    text,
  reference       text,
  created_at      timestamptz not null default now(),
  paid_at         timestamptz
);

-- ---------------------------------------------------------------------------
-- The public shortlist — a PROPOSAL. It carries no credentials, ever.
-- ---------------------------------------------------------------------------
create table if not exists shortlist (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  brief_id      uuid not null references brief(id) on delete cascade,
  token_hash    text not null unique,
  title         text not null,
  note          text,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz
);

create table if not exists shortlist_item (
  shortlist_id    uuid not null references shortlist(id) on delete cascade,
  sourced_post_id uuid not null references sourced_post(id) on delete cascade,
  position        integer not null,
  primary key (shortlist_id, sourced_post_id)
);

-- Opens and card expansions only. Deliberately NOT dwell time, which is polluted by
-- prefetching, link scanners and idle tabs, and must never be sold as buyer intent.
create table if not exists shortlist_view_event (
  id            bigserial primary key,
  shortlist_id  uuid not null references shortlist(id) on delete cascade,
  kind          text not null check (kind in ('opened','card_expanded','bundle_started')),
  item_id       uuid,
  at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- The authenticated, destination-bound handoff.
-- ---------------------------------------------------------------------------
create table if not exists handoff (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  license_term_id uuid not null references license_term(id) on delete cascade,
  destination_id  uuid not null references advertiser_destination(id) on delete cascade,
  state           text not null default 'issued'
                  check (state in ('issued','revealed','awaiting_verification','import_verified','revoked')),
  -- Delivery is NOT "we handed over a code". It is verified import into the named account.
  import_verified_at    timestamptz,
  import_evidence_id    uuid references evidence_artifact(id),
  created_at      timestamptz not null default now()
);

-- Deterministic, propose-only. Called "automations", not "agents": they are workflows, and
-- calling them agents would advertise sophistication this system does not have.
create table if not exists automation_run (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenant(id) on delete cascade,
  automation    text not null check (automation in ('sourcing','screening','pricing','outreach_drafting','packet_writing')),
  input         jsonb not null default '{}'::jsonb,
  proposal      jsonb not null default '{}'::jsonb,
  decision      text check (decision in ('accepted','rejected')),
  decided_by    uuid references app_user(id),
  decided_at    timestamptz,
  duration_ms   integer,
  created_at    timestamptz not null default now()
);

create index if not exists idx_sourced_post_brief on sourced_post(brief_id, priority_points desc);
create index if not exists idx_offer_state on offer(tenant_id, state);
create index if not exists idx_incident_lane on incident(tenant_id, severity, state);
