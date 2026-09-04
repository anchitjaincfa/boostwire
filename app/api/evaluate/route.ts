/**
 * POST /api/evaluate — drain the evaluation queue.
 *
 * Only the evaluator writes findings. Importers, portals and the simulator emit outbox events;
 * this endpoint turns those events into coverage graphs, correlated incidents and notifications.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { claimJobs, runJob } from '@/lib/orchestration/evaluator';
import { loadEvaluationInputs } from '@/lib/queries/console';
import { systemWallClock } from '@/lib/contract/clock';

export const dynamic = 'force-dynamic';

export async function POST() {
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
