/**
 * POST /api/evaluate — drain the evaluation queue.
 *
 * Only the evaluator writes findings. Importers, portals and the simulator emit outbox events;
 * this endpoint turns those events into coverage graphs, correlated incidents and notifications.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { requireOperator, auditOperatorAction } from '@/lib/operator-guard';
import { DEMO_TENANT_ID } from '@/lib/contract/tenant';
import { claimJobs, runJob } from '@/lib/orchestration/evaluator';
import { loadEvaluationInputs } from '@/lib/queries/console';
import { systemWallClock } from '@/lib/contract/clock';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  // Operator-only: this endpoint mutates tenant state.
  const guardSql = (() => { try { return getSql(); } catch { return null; } })();
  if (!guardSql) return NextResponse.json({ error: 'not connected' }, { status: 503 });
  const guard = await requireOperator(guardSql, request);
  if (!guard.ok) return guard.response;
  // Attribute the mutation: 'who advanced the clock' has to be answerable.
  try { await auditOperatorAction(guardSql, DEMO_TENANT_ID, guard.identity, 'evaluate.drained', {}); } catch {}
  try {
    const sql = getSql();
    const results: { jobId: string; ok: boolean; error?: string }[] = [];

    for (let pass = 0; pass < 5; pass++) {
      const jobs = await claimJobs(sql, systemWallClock, 10);
      if (jobs.length === 0) break;
      for (const job of jobs) {
        try {
          await runJob(
            { sql, wall: systemWallClock, loadInputs: (t, a) => loadEvaluationInputs(sql, t, a) },
            job.id,
          );
          results.push({ jobId: job.id, ok: true });
        } catch (e) {
          results.push({ jobId: job.id, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      }
    }
    return NextResponse.json({ processed: results.length, results });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
