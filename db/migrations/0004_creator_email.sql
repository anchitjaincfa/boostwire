-- Adds the column the creator-portal login identity needs: w5/lib/creator-data.ts resolves
-- "which creator is this magic link for" by seeding a creator-role app_user.id EQUAL to the
-- corresponding creator.id, and that app_user needs an email to log in with / receive the
-- magic link at. `creator` itself had no email column before this migration.
set search_path = boostwire, public;

alter table creator add column if not exists email text;
create index if not exists idx_creator_email on creator(email);
