-- GENERATED FROM lib/contract/tenant.ts BY scripts/gen-sql.mjs — DO NOT EDIT BY HAND.
-- Run `npm run gen:sql` after changing the constant. CI fails if this file is out of date.

set search_path = boostwire, public;

insert into tenant (id, slug, name)
values ('1444985f-a7b5-4370-9e1d-a7d185bf823a', 'demo', 'Boostwire Demo Desk')
on conflict (id) do update set slug = excluded.slug, name = excluded.name;
