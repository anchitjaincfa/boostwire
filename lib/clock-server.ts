/**
 * Demo-clock reads for surfaces that write evidence.
 *
 * Attestations (`observedAt`, `recordedAt`) are evaluated for freshness against the DEMO clock
 * (`lib/contract/attestation.ts#freshnessOf` takes a `DemoInstant`), so writers of new attestations
 * should stamp them with demo-now, not wall-now — otherwise a buyer attesting today, right after
 * the desk has fast-forwarded the demo clock, would look like they attested last week.
 *
 * This is the opposite clock from `lib/session.ts`, which is WALL-only on purpose. See the seam
 * guard in `lib/contract/clock.ts`.
 */
import 'server-only';
import type { Sql } from 'postgres';
import { makeDemoClock, type DemoInstant } from '@/lib/contract/clock';

/** Reads the tenant's demo-clock offset and returns the current DEMO instant. */
export async function getDemoNow(sql: Sql, tenantId: string): Promise<DemoInstant> {
  try {
    const [row] = await sql<{ demo_clock_offset_ms: string | number }[]>`
      select demo_clock_offset_ms from tenant where id = ${tenantId}
    `;
    const offset = row ? Number(row.demo_clock_offset_ms) : 0;
    return makeDemoClock(Number.isFinite(offset) ? offset : 0).now();
  } catch {
    return makeDemoClock(0).now();
  }
}
