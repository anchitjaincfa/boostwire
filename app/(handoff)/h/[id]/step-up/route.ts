/**
 * Step-up verification: re-proves the signed-in buyer's identity immediately before a credential
 * reveal. Authorises exactly ONE reveal window (`STEP_UP_TTL_MS`, WALL clock — see `lib/auth.ts`),
 * not the session itself.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession, markStepUpVerified, STEP_UP_TTL_SECONDS } from '@/lib/session';
import { verifyPassword, CREDENTIAL_ROUTE_HEADERS } from '@/lib/auth';

const Body = z.object({ password: z.string().min(1) });

export async function POST(request: Request) {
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

    const [user] = await sql<{ password_hash: string | null }[]>`
      select password_hash from app_user where id = ${record.session.userId}
    `;
    if (!user?.password_hash || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json(
        { ok: false, error: 'That password did not match.' },
        { status: 401, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    await markStepUpVerified(sql, record.id);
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
