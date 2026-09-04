/**
 * Creator counters the offer with their own number.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer, counterOffer } from '@/lib/creator-data';

const Body = z.object({ counterAskUsd: z.number().positive().max(1_000_000), note: z.string().max(2000).optional() });

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return NextResponse.json({ ok: false, error: 'Enter a valid counter amount.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    const context = await requireCreatorOffer(sql, record?.session ?? null);
    if (!context) {
      return NextResponse.json({ ok: false, error: 'Sign in from your offer link to do this.' }, { status: 401 });
    }
    if (!['sent', 'countered'].includes(context.offer.offerState)) {
      return NextResponse.json({ ok: false, error: 'This offer is no longer open to counter.' }, { status: 409 });
    }

    await counterOffer(sql, context.offer.offerId, body.counterAskUsd, `creator:${context.offer.creatorHandle}`, body.note ?? null);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
