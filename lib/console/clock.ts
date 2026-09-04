import 'server-only';
import type { Sql } from 'postgres';

/**
 * The DEMO clock, read from `tenant.demo_clock_offset_ms` — the time-travel simulator's offset
 * from real wall time. This is `DemoInstant` territory (licences, evidence, flights, incidents),
 * never `WallInstant` territory (sessions, invites, step-up). See lib/contract/clock.ts.
 */
export interface TenantClock {
  /** ISO instant: real now + the tenant's demo offset. */
  nowIso: string;
  offsetMs: number;
  tenantName: string;
}

export async function loadTenantClock(sql: Sql, tenantId: string): Promise<TenantClock | null> {
  const rows = await sql<Record<string, unknown>[]>`
    select demo_clock_offset_ms, name from tenant where id = ${tenantId}
  `;
  const row = rows[0];
  if (!row) return null;
  const offsetMs = Number(row.demo_clock_offset_ms ?? 0);
  return {
    offsetMs,
    tenantName: String(row.name),
    nowIso: new Date(Date.now() + offsetMs).toISOString(),
  };
}
