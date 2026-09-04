/**
 * Authorization for operator-only mutation endpoints.
 *
 * Found by adversarial review: `/api/simulator`, `/api/evaluate` and `/api/demo/reset` were
 * completely unauthenticated. Any visitor could restore a revoked grant, terminate a contract,
 * advance time, drain the queue, or wipe and reseed the tenant — and the reset "confirmation" was a
 * public constant that a GET happily disclosed.
 *
 * These are state-changing operator actions, so they require an operator session and are attributed
 * in the audit log. In a deployment where no operator account exists yet, an explicit
 * `DEMO_OPERATOR_TOKEN` header is accepted instead — but ONLY when that env var is set, so the
 * default posture is closed rather than open.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import type { Sql } from 'postgres';
import { getSession } from '@/lib/session';
import { CREDENTIAL_ROUTE_HEADERS } from '@/lib/auth';
import { jsonbParam } from '@/lib/db';

export interface OperatorIdentity {
  actor: string;
  userId: string | null;
}

export type GuardResult =
  | { ok: true; identity: OperatorIdentity }
  | { ok: false; response: NextResponse };

function deny(status: number, error: string): GuardResult {
  return {
    ok: false,
    response: NextResponse.json({ error }, { status, headers: CREDENTIAL_ROUTE_HEADERS }),
  };
}

export async function requireOperator(sql: Sql, request: Request): Promise<GuardResult> {
  // 1. A real operator/admin session.
  try {
    const record = await getSession(sql);
    if (record && (record.session.role === 'operator' || record.session.role === 'admin')) {
      return { ok: true, identity: { actor: `user:${record.session.userId}`, userId: record.session.userId } };
    }
    if (record) {
      return deny(403, 'This action requires an operator account.');
    }
  } catch {
    // fall through to the token path
  }

  // 2. An explicitly configured demo token. Absent env var => no bypass exists at all.
  const configured = process.env.DEMO_OPERATOR_TOKEN;
  if (configured && configured.length >= 16) {
    const presented = request.headers.get('x-boostwire-operator');
    if (presented && timingSafeEqualString(presented, configured)) {
      return { ok: true, identity: { actor: 'demo-operator-token', userId: null } };
    }
  }

  return deny(401, 'Sign in as an operator to perform this action.');
}

/** Constant-time compare so the token cannot be discovered a character at a time. */
function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Every operator mutation is attributed, so "who advanced the clock" is answerable. */
export async function auditOperatorAction(
  sql: Sql,
  tenantId: string,
  identity: OperatorIdentity,
  action: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await sql`
    insert into audit_event (tenant_id, actor, action, subject, detail)
    values (${tenantId}, ${identity.actor}, ${action}, ${tenantId},
            ${jsonbParam(detail)}::text::jsonb)
  `;
}
