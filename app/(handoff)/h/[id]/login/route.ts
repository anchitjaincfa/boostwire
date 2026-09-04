/**
 * Demo identity switcher — NOT a general sign-in endpoint.
 *
 * An adversarial review found the previous version minted a working sign-in link for WHATEVER
 * email address was submitted in the request body, as long as an `app_user` row with that email
 * existed — i.e. anyone who knew (or guessed) an enrolled buyer's email could mint that buyer's
 * session. That is an impersonation primitive, not a demo convenience.
 *
 * This route now accepts ONLY a `userId` drawn from the closed list this handoff's own page
 * already rendered (`loadDestinationMembers`), and independently re-verifies, server-side, that the
 * id:
 *   1. belongs to the DEMO tenant (`demoTenantId()`) — this switcher can never reach outside it,
 *   2. is an actual `destination_member` of THIS handoff's destination.
 * No free-text email is ever accepted or used to look anyone up. This still stands in for what
 * would be an emailed link in a real deployment — the UI says so plainly — but it can no longer be
 * pointed at an arbitrary identity.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { issueMagicLink } from '@/lib/session';
import { isDestinationMember } from '@/lib/auth';
import { demoTenantId } from '@/lib/contract/tenant';
import { loadHandoff } from '@/lib/handoff-data';

const Body = z.object({ userId: z.string().uuid() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let userId: string;
  try {
    ({ userId } = Body.parse(await request.json()));
  } catch {
    return NextResponse.json({ ok: false, error: 'Choose one of the listed demo identities.' }, { status: 400 });
  }

  try {
    const sql = getSql();

    const handoff = await loadHandoff(sql, id);
    if (!handoff) return NextResponse.json({ ok: false, error: 'Handoff not found.' }, { status: 404 });
    if (handoff.destinationMismatch) {
      return NextResponse.json(
        { ok: false, error: 'Data-integrity error on this handoff — contact your desk before continuing.' },
        { status: 409 },
      );
    }

    const [user] = await sql<{ id: string; tenant_id: string }[]>`
      select id, tenant_id from app_user where id = ${userId}
    `;
    // Closed to the demo tenant — the switcher is a demo-only convenience, never a general
    // cross-tenant lookup.
    if (!user || user.tenant_id !== demoTenantId()) {
      return NextResponse.json({ ok: false, error: 'That identity is not available in this demo.' }, { status: 403 });
    }

    const isMember = await isDestinationMember(sql, user.id, handoff.destinationId);
    if (!isMember) {
      return NextResponse.json(
        { ok: false, error: 'That identity is not enrolled on this handoff\'s destination.' },
        { status: 403 },
      );
    }

    const token = await issueMagicLink(sql, user.id, demoTenantId(), 'buyer_handoff');
    const link = `/h/${id}/consume?token=${encodeURIComponent(token)}`;
    return NextResponse.json({
      ok: true,
      demoLink: link,
      note: 'Demo identity switcher: stands in for an emailed sign-in link. Not available outside the demo tenant, and only for identities already enrolled on this destination.',
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
