/**
 * Consumes a buyer sign-in link and establishes a session. Single-use: a second click on the same
 * link (a forwarded copy, a second device, a re-opened email) authenticates nobody — see
 * `lib/session.ts#consumeMagicLink`. Establishing a session here still grants NOTHING on its own:
 * `authorizeReveal()` separately requires `destination_member` before anything on `/h/[id]` shows.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { consumeMagicLink, createSession } from '@/lib/session';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  const dest = new URL(`/h/${id}`, url.origin);

  if (!token) {
    dest.searchParams.set('error', 'missing_token');
    return NextResponse.redirect(dest);
  }

  try {
    const sql = getSql();
    const consumed = await consumeMagicLink(sql, token, 'buyer_handoff');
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
