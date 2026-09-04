/**
 * ORCHESTRATION — the workstream Codex round 4 said nobody owned.
 *
 *   "W1 is pure; W2/W3/W6 mutate state; W4 displays it. Nobody explicitly owns transactional
 *    outbox creation, evaluation-job claiming/retries, persisting and correlating findings,
 *    incident lifecycle transitions, boundary-triggered reevaluation, notification delivery,
 *    cache invalidation, dead-letter/replay. This will compile as nine components and fail as a
 *    product."
 *
 * Two invariants this module exists to enforce:
 *
 *  1. ONLY the evaluator writes findings. Importers, portals and the simulator emit OUTBOX EVENTS.
 *     If an importer also wrote findings, every finding would double (W1<->W3 seam).
 *
 *  2. Coverage changes with NO state mutation — a licence simply ends. Nothing writes a row at that
 *     instant, so nothing would enqueue a job. The evaluator therefore schedules a
 *     `boundary.reached` event at every future boundary it observes.
 */
import type { Sql } from 'postgres';
import { evaluateCoverage, type EvaluationInput } from '@/lib/engine/coverage';
import { correlate, type CorrelatedIncident } from '@/lib/engine/correlate';
import { shouldRenotify, type Incident } from '@/lib/contract/incident';
import { backoffMs, LEASE_MS, nextBoundaries, type OutboxEventType } from '@/lib/contract/events';
import { resolveWindow } from '@/lib/contract/time';
import { jsonbParam } from '@/lib/db';
import type { DemoInstant, WallClock } from '@/lib/contract/clock';

export interface EvaluatorDeps {
  sql: Sql;
  wall: WallClock;
  /** Loads everything the pure engine needs. The ONLY I/O in the evaluation path. */
  loadInputs(tenantId: string, assetIds: readonly string[]): Promise<EvaluationInput[]>;
}

/**
 * Enqueue an outbox event. MUST be called inside the same transaction as the state mutation that
 * caused it — a fire-and-forget call after the response can be dropped when a serverless
 * invocation freezes (W3<->W6 seam).
 */
export async function enqueue(
  sql: Sql,
  args: {
    tenantId: string;
    type: OutboxEventType;
    scopeAssetIds: readonly string[];
    payload: Record<string, unknown>;
    evaluateAsOf: DemoInstant;
  },
): Promise<string> {
  const [event] = await sql<{ id: string }[]>`
    insert into outbox_event (tenant_id, type, scope_asset_ids, payload, evaluate_as_of)
    values (${args.tenantId}, ${args.type}, ${sql.array(args.scopeAssetIds as string[])},
            ${jsonbParam(args.payload)}::text::jsonb, ${args.evaluateAsOf})
    returning id
  `;
  await sql`insert into evaluation_job (event_id, tenant_id) values (${event.id}, ${args.tenantId})`;
  return event.id;
}

/**
 * Claim a batch of pending jobs with a WALL-clock lease.
 * Wall, not demo: advancing the simulator must never expire a lease or a session.
 */
export async function claimJobs(sql: Sql, wall: WallClock, limit = 10) {
  const leaseUntil = new Date(Date.parse(wall.now()) + LEASE_MS).toISOString();
  return sql<
    { id: string; event_id: string; tenant_id: string; attempts: number; max_attempts: number }[]
  >`
    update evaluation_job j
       set state = 'claimed', claimed_until = ${leaseUntil}, attempts = j.attempts + 1
     where j.id in (
       select id from evaluation_job
        where state = 'pending'
           or (state = 'claimed' and claimed_until < ${wall.now()})
           or (state = 'failed' and attempts < max_attempts)
        order by created_at
        limit ${limit}
        for update skip locked
     )
    returning j.id, j.event_id, j.tenant_id, j.attempts, j.max_attempts
  `;
}

export interface EvaluationResult {
  opened: number;
  updated: number;
  resolved: number;
  renotified: number;
  boundariesScheduled: number;
}

/** Run one job: evaluate its scope, correlate, reconcile incidents, schedule boundaries. */
export async function runJob(deps: EvaluatorDeps, jobId: string): Promise<EvaluationResult> {
  const { sql } = deps;
  const [job] = await sql<
    { id: string; tenant_id: string; scope_asset_ids: string[]; evaluate_as_of: string; attempts: number; max_attempts: number }[]
  >`
    select j.id, j.tenant_id, e.scope_asset_ids, e.evaluate_as_of, j.attempts, j.max_attempts
      from evaluation_job j join outbox_event e on e.id = j.event_id
     where j.id = ${jobId}
  `;
  if (!job) throw new Error(`job ${jobId} not found`);

  try {
    const asOf = job.evaluate_as_of as DemoInstant;
    const inputs = await deps.loadInputs(job.tenant_id, job.scope_asset_ids);

    const correlated: CorrelatedIncident[] = [];
    const boundaries: number[] = [];

    for (const input of inputs) {
      const graph = evaluateCoverage(input, asOf);
      correlated.push(...correlate(graph, input, asOf));
      boundaries.push(
        ...nextBoundaries({
          licenseEndsMs: safeEnd(input),
          authorizationEndsMs: null,
          evidenceStaleAtMs: input.attestations.map(
            (a) => Date.parse(a.observedAt) + 30 * 86_400_000,
          ),
          runbookDeadlineMs: null,
          nowMs: Date.parse(asOf),
        }),
      );
    }

    const result = await reconcile(sql, job.tenant_id, correlated, asOf);

    // Schedule the NEXT boundary only — re-evaluation will schedule the one after it.
    let scheduled = 0;
    const next = boundaries.sort((a, b) => a - b)[0];
    if (next !== undefined) {
      await enqueue(sql, {
        tenantId: job.tenant_id,
        type: 'boundary.reached',
        scopeAssetIds: job.scope_asset_ids,
        payload: { boundaryMs: next },
        evaluateAsOf: new Date(next).toISOString() as DemoInstant,
      });
      scheduled = 1;
    }

    await sql`update evaluation_job set state = 'succeeded', last_error = null where id = ${jobId}`;
    return { ...result, boundariesScheduled: scheduled };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = job.attempts >= job.max_attempts;
    await sql`
      update evaluation_job
         set state = ${dead ? 'dead_letter' : 'failed'}, last_error = ${message}
       where id = ${jobId}
    `;
    if (dead) {
      // A dead-lettered job means coverage is UNKNOWN, which must never look like "fine".
      await sql`
        insert into audit_event (tenant_id, actor, action, subject, detail)
        values (${job.tenant_id}, 'evaluator', 'evaluation.dead_letter', ${jobId},
                ${jsonbParam({ error: message })}::text::jsonb)
      `;
    }
    throw err;
  }
}

function safeEnd(input: EvaluationInput): number | null {
  try {
    return resolveWindow({
      start: input.licenseTermVersion.windowStart,
      end: input.licenseTermVersion.windowEnd,
      endInclusive: input.licenseTermVersion.endInclusive,
      timezone: input.licenseTermVersion.controllingTimezone,
    }).endExclusiveMs;
  } catch {
    return null;
  }
}

/**
 * Reconcile correlated incidents against what is already open.
 *
 * Dedupe is by fingerprint: re-evaluation UPDATES an incident rather than opening a second one.
 * Re-notification happens only on severity escalation, new scope, a missed deadline, or a reopen.
 */
async function reconcile(
  sql: Sql,
  tenantId: string,
  correlated: readonly CorrelatedIncident[],
  asOf: DemoInstant,
): Promise<Omit<EvaluationResult, 'boundariesScheduled'>> {
  let opened = 0, updated = 0, resolved = 0, renotified = 0;
  const seen = new Set<string>();

  for (const c of correlated) {
    seen.add(c.fingerprint);
    const [existing] = await sql<Incident[]>`
      select * from incident where tenant_id = ${tenantId} and fingerprint = ${c.fingerprint}
    `;

    if (!existing) {
      const [row] = await sql<{ id: string }[]>`
        insert into incident (tenant_id, fingerprint, root_cause_code, severity, state, title,
                              opened_at, safe_through, exposure_predicates)
        values (${tenantId}, ${c.fingerprint}, ${c.rootCauseCode}, ${c.severity}, 'new', ${c.title},
                ${asOf}, ${c.safeThrough}, ${sql.array(c.exposurePredicates)})
        returning id
      `;
      await insertFindings(sql, row.id, c);
      opened++;
      continue;
    }

    const before = existing;
    const newFindings = await insertFindings(sql, existing.id, c);
    const wasResolved = existing.state === 'resolved';
    const [after] = await sql<Incident[]>`
      update incident
         set severity = ${c.severity},
             safe_through = ${c.safeThrough},
             exposure_predicates = ${sql.array(c.exposurePredicates)},
             state = ${wasResolved ? 'reopened' : existing.state},
             resolved_at = ${wasResolved ? null : existing.resolvedAt}
       where id = ${existing.id}
      returning *
    `;
    updated++;

    const reason = shouldRenotify(before, after, newFindings);
    if (reason) {
      await sql`insert into notification_delivery (incident_id, reason) values (${existing.id}, ${reason})`;
      renotified++;
    }
  }

  // Anything previously open whose root cause no longer reproduces is resolved BY EVIDENCE.
  // SEV-0 is excluded: it stays visible until stop/delete evidence exists, never auto-closes.
  const closed = await sql<{ id: string }[]>`
    update incident
       set state = 'resolved', resolved_at = ${asOf}
     where tenant_id = ${tenantId}
       and state <> 'resolved'
       and severity <> 'SEV_0'
       and fingerprint <> all(${sql.array([...seen])}::text[])
    returning id
  `;
  resolved = closed.length;

  return { opened, updated, resolved, renotified };
}

async function insertFindings(sql: Sql, incidentId: string, c: CorrelatedIncident): Promise<number> {
  let inserted = 0;
  for (const f of c.findings) {
    const rows = await sql<{ id: string }[]>`
      insert into incident_finding (incident_id, detector_id, summary, payload, observed_at)
      values (${incidentId}, ${f.detectorId}, ${f.summary},
              ${jsonbParam(f.payload)}::text::jsonb, ${f.observedAt})
      on conflict (incident_id, detector_id) do update
        set summary = excluded.summary, payload = excluded.payload, observed_at = excluded.observed_at
      returning (xmax = 0) as id
    `;
    if (rows.length > 0) inserted++;
  }
  return inserted;
}

export { backoffMs };
