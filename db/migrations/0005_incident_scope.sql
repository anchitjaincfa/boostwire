-- An incident must record WHICH subject it governs.
--
-- Without this, the evaluator's auto-resolve step could not tell whether an incident fell inside
-- the scope it had just evaluated. Evaluating asset A would therefore close open incidents about
-- asset B, purely because B's fingerprint did not appear in A's results.
--
-- The handoff surface's credential blocker also depends on these columns: it looks up open
-- SEV-0/SEV-1 incidents by (governed_subject_type, governed_subject_id) for the licence/asset it
-- is about to reveal a credential for. Every seeded incident MUST populate both columns with the
-- same values lib/engine/correlate.ts#scopeFor() would compute for that root cause.

set search_path = boostwire, public;

alter table incident add column if not exists governed_subject_type text;
alter table incident add column if not exists governed_subject_id   text;

create index if not exists idx_incident_subject
  on incident(tenant_id, governed_subject_type, governed_subject_id);
