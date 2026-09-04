/**
 * Generates db/migrations/0003_demo_tenant.sql FROM lib/contract/tenant.ts.
 *
 * This exists because of the single highest-probability silent failure in a parallel build:
 * "W0 exports a TS UUID, W8's SQL seed hardcodes a different UUID, and W4/W6 use a slug such as
 * `demo`. Everything exists, but every query returns zero rows."
 *
 * A SQL seed cannot import a TypeScript constant, so the constant GENERATES the SQL, and CI
 * re-runs this generator and fails on any diff.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync('lib/contract/tenant.ts', 'utf8');
const pick = (name) => {
  const m = src.match(new RegExp(`export const ${name} = '([^']+)'`));
  if (!m) throw new Error(`could not read ${name} from lib/contract/tenant.ts`);
  return m[1];
};

const id = pick('DEMO_TENANT_ID');
const slug = pick('DEMO_TENANT_SLUG');
const name = pick('DEMO_TENANT_NAME');

const sql = `-- GENERATED FROM lib/contract/tenant.ts BY scripts/gen-sql.mjs — DO NOT EDIT BY HAND.
-- Run \`npm run gen:sql\` after changing the constant. CI fails if this file is out of date.

set search_path = boostwire, public;

insert into tenant (id, slug, name)
values ('${id}', '${slug}', ${JSON.stringify(name).replace(/"/g, "'")})
on conflict (id) do update set slug = excluded.slug, name = excluded.name;
`;

writeFileSync('db/migrations/0003_demo_tenant.sql', sql);
console.log(`wrote db/migrations/0003_demo_tenant.sql for tenant ${id} (${slug})`);
