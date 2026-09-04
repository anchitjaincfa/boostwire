/**
 * Consumes a creator magic link (`purpose: 'creator_offer'`) and establishes a session, then
 * redirects to the clean `/c/[token]` URL. Single-use: a link consumed once cannot be consumed
 * again — see `lib/session.ts#consumeMagicLink`. Once a session exists, `page.tsx` reuses it rather
 * than re-consuming the link on every visit, so the creator can come back to their own portal
 * without the link "using itself up".
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { consumeMagicLink, createSession } from '@/lib/session';

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const dest = new URL(`/c/${token}`, _request.url);

  try {
    const sql = getSql();
    const consumed = await consumeMagicLink(sql, token, 'creator_offer');
    if (!consumed) {
      dest.searchParams.set('error', 'invalid_link');
      return NextResponse.redirect(dest);
    }
    await createSession(sql, consumed.userId, consumed.tenantId);
    return NextResponse.redirect(dest);
  } catch {
    dest.searchParams.set('error', 'unavailable');
    return NextResponse.redirect(dest);
  }
}
