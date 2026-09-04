/**
 * Client-side telemetry sink for the public shortlist: card expansions and "build a bundle"
 * starts. Deliberately narrow — this route can log exactly two `kind` values and nothing that
 * looks like dwell time, which the contract explicitly forbids presenting as buyer intent.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { loadShortlistByToken, logShortlistEvent, type ShortlistEventKind } from '@/lib/shortlist-data';

const Body = z.object({
  kind: z.enum(['card_expanded', 'bundle_started']),
  itemId: z.string().uuid().nullable().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_body' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const shortlist = await loadShortlistByToken(sql, token);
    if (!shortlist || shortlist.isExpired) {
      return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
    }
    await logShortlistEvent(sql, shortlist.id, body.kind as ShortlistEventKind, body.itemId ?? null);
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch {
    // Telemetry never surfaces a 500 to the visitor.
    return NextResponse.json({ ok: true }, { status: 202 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
