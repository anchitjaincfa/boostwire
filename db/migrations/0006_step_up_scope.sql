-- Step-up must authorise ONE SPECIFIC handoff, not "any reveal in the next three minutes" for the
-- session. Without this column, a single password re-entry silently authorised a reveal on ANY
-- handoff the member happened to have access to during the freshness window — found in an
-- adversarial security review of the credential path.

set search_path = boostwire, public;

alter table session add column if not exists step_up_handoff_id uuid;
