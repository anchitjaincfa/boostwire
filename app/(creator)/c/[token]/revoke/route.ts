/**
 * Creator requests revocation.
 *
 * An adversarial review found this used to only append an `offer_event`: nothing actually stopped
 * a reveal from proceeding while the request sat unread, and nothing scheduled the engine to
 * notice. It now ALSO freezes release immediately — atomically, via
 * `lib/handoff-data.ts#freezeHandoffsForLicenseTerm`, which sets every handoff on this licence term
 * to `state = 'revoked'` (making `authorizeReveal()`'s existing `handoff_revoked` denial fire) and
 * enqueues an `outbox_event` + `evaluation_job` in the SAME transaction.
 *
 * This still does not itself assert that the PLATFORM grant has been revoked — that is a fact only
 * the platform or the buyer can observe — so the note is also recorded as an `offer_event`, not an
 * `authorization.revoked` attestation. "Frozen pending the creator's request" is an honest,
 * Boostwire-internal fact; "the platform confirmed revocation" would not be.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer, requestRevocation } from '@/lib/creator-data';
import { freezeHandoffsForLicenseTerm } from '@/lib/handoff-data';
import { getDemoNow } from '@/lib/clock-server';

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

    let frozenCount = 0;
    if (context.offer.licenseTermId) {
      const demoNow = await getDemoNow(sql, record!.session.tenantId);
      const frozen = await freezeHandoffsForLicenseTerm(sql, {
        tenantId: record!.session.tenantId,
        licenseTermId: context.offer.licenseTermId,
        licensedAssetId: context.offer.licensedAssetId,
        evaluateAsOf: demoNow,
        reason: `creator revocation request: ${body.note}`,
      });
      frozenCount = frozen.length;
    }

    return NextResponse.json({ ok: true, frozenHandoffs: frozenCount });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
