/**
 * Step-up verification: re-proves the signed-in buyer's identity immediately before a credential
 * reveal. Authorises exactly ONE reveal, on exactly THIS handoff (`STEP_UP_TTL_MS`, WALL clock —
 * see `lib/auth.ts`), not the session itself and not any other handoff the member can access.
 *
 * Bound to `handoffId` per an adversarial security review: the earlier, session-wide version let a
 * single password re-entry authorise a reveal on ANY handoff the member happened to have access to
 * during the three-minute freshness window, not just the one they were looking at.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession, markStepUpVerified, STEP_UP_TTL_SECONDS } from '@/lib/session';
import { verifyPassword, isDestinationMember, CREDENTIAL_ROUTE_HEADERS } from '@/lib/auth';
import { loadHandoff } from '@/lib/handoff-data';

const Body = z.object({ password: z.string().min(1) });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let password: string;
  try {
    ({ password } = Body.parse(await request.json()));
  } catch {
    return NextResponse.json({ ok: false, error: 'Enter your password.' }, { status: 400, headers: CREDENTIAL_ROUTE_HEADERS });
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    if (!record) {
      return NextResponse.json(
        { ok: false, error: 'Sign in with the account this handoff was issued to.' },
        { status: 401, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    const handoff = await loadHandoff(sql, id);
    if (!handoff) {
      return NextResponse.json({ ok: false, error: 'Handoff not found.' }, { status: 404, headers: CREDENTIAL_ROUTE_HEADERS });
    }
    if (handoff.destinationMismatch) {
      return NextResponse.json(
        { ok: false, error: 'Data-integrity error on this handoff — contact your desk before continuing.' },
        { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }
    const isMember = await isDestinationMember(sql, record.session.userId, handoff.destinationId);
    if (!isMember) {
      return NextResponse.json(
        { ok: false, error: 'Your account is not enrolled on this destination.' },
        { status: 403, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    const [user] = await sql<{ password_hash: string | null }[]>`
      select password_hash from app_user where id = ${record.session.userId}
    `;
    if (!user?.password_hash || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json(
        { ok: false, error: 'That password did not match.' },
        { status: 401, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    await markStepUpVerified(sql, record.id, handoff.id);
    return NextResponse.json(
      { ok: true, validForSeconds: STEP_UP_TTL_SECONDS },
      { status: 200, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Boostwire could not reach its database. Try again shortly.' },
      { status: 503, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  }
}

export function GET() {
  return NextResponse.json(
    { error: 'method_not_allowed' },
    { status: 405, headers: { ...CREDENTIAL_ROUTE_HEADERS, Allow: 'POST' } },
  );
}
