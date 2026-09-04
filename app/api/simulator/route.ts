/**
 * POST /api/simulator — drive the time-travel demo.
 *
 * The action vocabulary is validated with a strict Zod union, so a UI that sends
 * `change_account` when the server implements `change_destination` gets a 400 naming the
 * problem, rather than a silent no-op that makes the simulator look broken.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { requireOperator, auditOperatorAction } from '@/lib/operator-guard';
import { DEMO_TENANT_ID } from '@/lib/contract/tenant';
import { SimulatorAction, applySimulatorAction, currentDemoOffsetMs, demoNowFrom } from '@/lib/simulator';
import { claimJobs, runJob } from '@/lib/orchestration/evaluator';
import { loadEvaluationInputs } from '@/lib/queries/console';
import { systemWallClock } from '@/lib/contract/clock';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const sql = getSql();
    const offset = await currentDemoOffsetMs(sql, DEMO_TENANT_ID);
    return NextResponse.json({ demoNow: demoNowFrom(offset), offsetMs: offset, wallNow: systemWallClock.now() });
  } catch (e) {
    return NextResponse.json({ error: message(e), connected: false }, { status: 503 });
  }
}

export async function POST(request: Request) {
  // Operator-only: this endpoint mutates tenant state.
  const guardSql = (() => { try { return getSql(); } catch { return null; } })();
  if (!guardSql) return NextResponse.json({ error: 'not connected' }, { status: 503 });
  const guard = await requireOperator(guardSql, request);
  if (!guard.ok) return guard.response;
  // Attribute the mutation: 'who advanced the clock' has to be answerable.
  try { await auditOperatorAction(guardSql, DEMO_TENANT_ID, guard.identity, 'simulator.invoked', {}); } catch {}
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  }

  const parsed = SimulatorAction.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'unknown or malformed simulator action', detail: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const sql = getSql();
    const result = await applySimulatorAction(sql, DEMO_TENANT_ID, parsed.data);

    // Drain the queue synchronously so the response reflects the new world. A background
    // trigger would be dropped when the serverless invocation freezes after responding.
    const drained = await drain(sql);

    return NextResponse.json({ ...result, evaluated: drained });
  } catch (e) {
    return NextResponse.json({ error: message(e) }, { status: 500 });
  }
}

async function drain(sql: ReturnType<typeof getSql>): Promise<number> {
  let ran = 0;
  for (let i = 0; i < 5; i++) {
    const jobs = await claimJobs(sql, systemWallClock, 10);
    if (jobs.length === 0) break;
    for (const job of jobs) {
      try {
        await runJob({ sql, wall: systemWallClock, loadInputs: (t, a) => loadEvaluationInputs(sql, t, a) }, job.id);
        ran++;
      } catch {
        // runJob already recorded the failure and the retry/dead-letter state.
      }
    }
  }
  return ran;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
