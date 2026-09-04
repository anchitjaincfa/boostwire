/** Fails loudly if the SQL seed and lib/contract/tenant.ts have drifted apart. */
import postgres from 'postgres';
import { readFileSync } from 'node:fs';

const src = readFileSync('lib/contract/tenant.ts', 'utf8');
const id = src.match(/export const DEMO_TENANT_ID = '([^']+)'/)?.[1];
const slug = src.match(/export const DEMO_TENANT_SLUG = '([^']+)'/)?.[1];

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const [row] = await sql`select id, slug from boostwire.tenant where id = ${id}`;
  if (!row) {
    console.error(`FAIL: demo tenant ${id} is missing. The SQL seed and the TypeScript constant have diverged.`);
    process.exit(1);
  }
  if (row.slug !== slug) {
    console.error(`FAIL: slug drift — db has '${row.slug}', contract has '${slug}'`);
    process.exit(1);
  }
  console.log(`ok: demo tenant ${id} (${slug}) present`);
} finally {
  await sql.end({ timeout: 5 });
}
