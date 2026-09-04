/**
 * Creator requests revocation. This records the REQUEST — it does not itself assert that the
 * platform grant has actually been revoked (that is a fact only the platform or the buyer can
 * observe), so it writes an `offer_event`, not an `authorization.revoked` attestation.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer, requestRevocation } from '@/lib/creator-data';

const Body = z.object({ note: z.string().trim().min(1).max(2000) });

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return NextResponse.json({ ok: false, error: 'Tell us briefly why you are requesting revocation.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    const context = await requireCreatorOffer(sql, record?.session ?? null);
    if (!context) {
      return NextResponse.json({ ok: false, error: 'Sign in from your offer link to do this.' }, { status: 401 });
    }

    await requestRevocation(sql, context.offer.offerId, `creator:${context.offer.creatorHandle}`, body.note);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
