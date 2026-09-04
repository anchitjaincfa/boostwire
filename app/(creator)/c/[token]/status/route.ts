/**
 * Machine-readable status snapshot for the signed-in creator's offer — offer/licence state and
 * payout, nothing else. No credential column is ever selected here: the creator supplied it, they
 * never need it read back.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer } from '@/lib/creator-data';

export async function GET() {
  try {
    const sql = getSql();
    const record = await getSession(sql);
    const context = await requireCreatorOffer(sql, record?.session ?? null);
    if (!context) {
      return NextResponse.json({ ok: false, error: 'Sign in from your offer link to see status.' }, { status: 401 });
    }
    const { offer } = context;
    return NextResponse.json({
      ok: true,
      offerState: offer.offerState,
      creatorAccepted: offer.creatorAccepted,
      buyerAccepted: offer.buyerAccepted,
      authorizationSubmitted: offer.authorizationId !== null,
      payout: offer.payout,
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}
