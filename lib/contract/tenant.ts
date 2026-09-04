/**
 * THE demo tenant identity.
 *
 * SEAM GUARD (Codex round 4, W0<->W8) — the highest-probability silent failure in the whole build:
 *
 *   "W0 exports a TS UUID, W8's SQL seed hardcodes a different UUID, and W4/W6 use a slug such as
 *    `demo`. Everything exists, but every query returns zero rows."
 *
 * This exact failure has happened before on a previous project (two agents chose different demo
 * tenant ids and composite-key tenancy hid every row).
 *
 * Mitigation, in three parts:
 *   1. ONE literal, here.
 *   2. `db/migrations/0002_tenant_seed.sql` is GENERATED from this file by `npm run gen:sql`, so the
 *      SQL cannot drift. CI re-runs the generator and fails on any diff.
 *   3. `assertDemoTenant()` runs after seeding and after boot, and fails loudly rather than
 *      returning an empty page.
 */

export const DEMO_TENANT_ID = '1444985f-a7b5-4370-9e1d-a7d185bf823a';
export const DEMO_TENANT_SLUG = 'demo';
export const DEMO_TENANT_NAME = 'Boostwire Demo Desk';

/** Never resolve a tenant from a user-supplied slug in demo code paths — always use the constant. */
export function demoTenantId(): string {
  return DEMO_TENANT_ID;
}

export async function assertDemoTenant(
  query: (id: string) => Promise<{ id: string; slug: string } | null>,
): Promise<void> {
  const row = await query(DEMO_TENANT_ID);
  if (!row) {
    throw new Error(
      `demo tenant ${DEMO_TENANT_ID} is missing. The SQL seed and lib/contract/tenant.ts have diverged — ` +
        `run \`npm run gen:sql\` and re-seed.`,
    );
  }
  if (row.slug !== DEMO_TENANT_SLUG) {
    throw new Error(`demo tenant slug drift: db has '${row.slug}', contract has '${DEMO_TENANT_SLUG}'`);
  }
}

/** Credential placeholder. Deliberately unmistakable — never a plausible-looking fake code. */
export function demoCredential(n: number): string {
  return `DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-${String(n).padStart(4, '0')}`;
}

export const DEMO_CREDENTIAL_PREFIX = 'DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-';
