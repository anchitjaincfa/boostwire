/**
 * POST /api/demo/reset — restore the demo corpus.
 *
 * Deliberately guarded: it truncates and rebuilds every table in the tenant, so it requires an
 * explicit confirmation token rather than being reachable by an accidental GET or a link prefetch.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { requireOperator, auditOperatorAction } from '@/lib/operator-guard';
import { DEMO_TENANT_ID } from '@/lib/contract/tenant';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { error: 'reset is a POST with {"confirm":"reset-demo"} — a GET could be triggered by a link prefetch' },
    { status: 405, headers: { Allow: 'POST' } },
  );
}

export async function POST(request: Request) {
  // Operator-only: this endpoint mutates tenant state.
  const guardSql = (() => { try { return getSql(); } catch { return null; } })();
  if (!guardSql) return NextResponse.json({ error: 'not connected' }, { status: 503 });
  const guard = await requireOperator(guardSql, request);
  if (!guard.ok) return guard.response;
  // Attribute the mutation: 'who advanced the clock' has to be answerable.
  try { await auditOperatorAction(guardSql, DEMO_TENANT_ID, guard.identity, 'demo.reset', {}); } catch {}
  let body: { confirm?: string } = {};
  try {
    body = (await request.json()) as { confirm?: string };
  } catch {
    /* fall through to the guard below */
  }
  if (body.confirm !== 'reset-demo') {
    return NextResponse.json({ error: 'send {"confirm":"reset-demo"}' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const { seedDatabase } = await import('@/lib/seed/insert');
    const corpus = await seedDatabase(new Date().toISOString(), 20260904);
    await sql`update tenant set demo_clock_offset_ms = 0 where id = ${DEMO_TENANT_ID}`;
    return NextResponse.json({
      ok: true,
      brands: corpus.brands.length,
      creators: corpus.creators.length,
      assets: corpus.licensedAssets.length,
      incidents: corpus.incidents.length,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
