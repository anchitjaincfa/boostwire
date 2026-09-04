/**
 * The orchestration contract — transactional outbox + evaluation jobs.
 *
 * Codex round 4 named this the single largest hole in the plan:
 *
 *   "No workstream owns application orchestration. W1 is pure; W2/W3/W6 mutate state; W4 displays
 *    it. Nobody explicitly owns transactional outbox creation, evaluation-job claiming/retries,
 *    persisting and correlating findings, incident lifecycle transitions, boundary-triggered
 *    reevaluation, notification delivery, cache invalidation, dead-letter/replay. This will compile
 *    as nine components and fail as a product."
 *
 * Two rules follow, and both are enforced here:
 *
 * 1. ANY state mutation that could change coverage writes an outbox row IN THE SAME TRANSACTION.
 *    Fire-and-forget evaluation after a request is not acceptable — a serverless invocation can
 *    freeze the moment it returns a response (seam guard, W3<->W6).
 *
 * 2. ONLY the evaluator emits findings. An importer emits an event; it never writes findings
 *    itself. Otherwise W3 emits one finding per CSV row while W1 also detects over the manifest,
 *    and every finding doubles (seam guard, W1<->W3).
 */
import { z } from 'zod';

export const OutboxEventType = z.enum([
  'license.accepted',
  'license.amended',
  'license.terminated',
  'authorization.attested',
  'authorization.revoked',
  'import.manifest_committed',
  'evidence.recorded',
  'evidence.revoked',
  'winddown.proof_submitted',
  'clock.advanced',
  'seed.reset',
  'boundary.reached',
]);
export type OutboxEventType = z.infer<typeof OutboxEventType>;

export const OutboxEvent = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  type: OutboxEventType,
  /**
   * The evaluation scope this event invalidates. The evaluator re-derives coverage for exactly
   * these assets — not the whole tenant, and not just the one row that changed.
   */
  scopeAssetIds: z.array(z.string().uuid()).default([]),
  payload: z.record(z.string(), z.unknown()).default({}),
  /** Demo-clock instant the event is evaluated AT. */
  evaluateAsOf: z.string().datetime(),
  createdAt: z.string().datetime(),
}).strict();
export type OutboxEvent = z.infer<typeof OutboxEvent>;

export const JobState = z.enum(['pending', 'claimed', 'succeeded', 'failed', 'dead_letter']);
export type JobState = z.infer<typeof JobState>;

export const EvaluationJob = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  tenantId: z.string().uuid(),
  state: JobState,
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1).default(5),
  /** Wall-clock lease. Uses WALL time, never demo time — advancing the sim must not expire leases. */
  claimedUntil: z.string().datetime().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string().datetime(),
}).strict();
export type EvaluationJob = z.infer<typeof EvaluationJob>;

export const MAX_ATTEMPTS = 5;
export const LEASE_MS = 60_000;

/** Exponential backoff with a cap, in wall-clock ms. */
export function backoffMs(attempts: number): number {
  return Math.min(2 ** attempts * 1_000, 60_000);
}

export function isDeadLettered(job: Pick<EvaluationJob, 'attempts' | 'maxAttempts'>): boolean {
  return job.attempts >= job.maxAttempts;
}

/**
 * Boundary-triggered re-evaluation.
 *
 * Coverage can change with NO state mutation at all: a licence simply ends. Nothing writes a row
 * at that instant, so nothing would enqueue a job. The evaluator therefore also schedules a
 * `boundary.reached` event at every future boundary it observes while evaluating.
 */
export function nextBoundaries(input: {
  licenseEndsMs: number | null;
  authorizationEndsMs: number | null;
  evidenceStaleAtMs: readonly number[];
  runbookDeadlineMs: number | null;
  nowMs: number;
}): number[] {
  return [
    input.licenseEndsMs,
    input.authorizationEndsMs,
    input.runbookDeadlineMs,
    ...input.evidenceStaleAtMs,
  ]
    .filter((t): t is number => t !== null && t > input.nowMs)
    .sort((a, b) => a - b);
}
