/**
 * Starts a buyer sign-in. Issues a single-use magic link (`purpose: 'buyer_handoff'`).
 *
 * This demo build has no outbound email provider in its dependency list, so the link is returned
 * in the JSON response and shown inline in the UI, clearly labeled as a stand-in for what would be
 * an emailed link in production. It is NEVER the credential — it only ever authenticates the
 * signed-in identity; per `lib/auth.ts`, that identity still has to be an enrolled
 * `destination_member` before the handoff page shows anything.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { issueMagicLink } from '@/lib/session';
import { demoTenantId } from '@/lib/contract/tenant';

const Body = z.object({ email: z.string().email() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let email: string;
  try {
    ({ email } = Body.parse(await request.json()));
  } catch {
    return NextResponse.json({ ok: false, error: 'Enter a valid email address.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const [user] = await sql<{ id: string }[]>`
      select id from app_user where tenant_id = ${demoTenantId()} and lower(email) = lower(${email})
    `;
    if (!user) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'No Boostwire sign-in exists for that email. Ask whoever owns this destination to add you as a member first.',
        },
        { status: 404 },
      );
    }
    const token = await issueMagicLink(sql, user.id, demoTenantId(), 'buyer_handoff');
    const link = `/h/${id}/consume?token=${encodeURIComponent(token)}`;
    return NextResponse.json({
      ok: true,
      demoLink: link,
      note: 'This demo has no email provider wired up, so the sign-in link is returned here instead of being emailed. It is single-use and expires shortly.',
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
