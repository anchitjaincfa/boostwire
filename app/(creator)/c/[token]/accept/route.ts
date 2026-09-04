/**
 * Creator accepts the offer: a typed-name + content-hash acceptance record against the EXISTING
 * `license_term_version` (drafted upstream from the brief/offer — this route does not fabricate
 * terms). Requires the client to have shown every disclosure item and to submit `acknowledged: true`;
 * the server independently re-checks that flag rather than trusting the button was merely clickable.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer, acceptOffer, recordCreatorAcceptance } from '@/lib/creator-data';
import { computeCanonicalContentHash } from '@/lib/terms-hash';

const Body = z.object({ typedName: z.string().trim().min(2).max(200), acknowledged: z.literal(true) });

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Type your full legal name and confirm you have read every term above.' },
      { status: 400 },
    );
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    const context = await requireCreatorOffer(sql, record?.session ?? null);
    if (!context) {
      return NextResponse.json({ ok: false, error: 'Sign in from your offer link to do this.' }, { status: 401 });
    }
    if (!context.offer.licenseTermVersionId) {
      return NextResponse.json(
        { ok: false, error: 'Licence terms have not been finalized for this offer yet — check back soon.' },
        { status: 409 },
      );
    }

    // The ONE authoritative canonical-terms snapshot — see lib/terms-hash.ts. This route used to
    // build its own snapshot with `adAccountIds: []` while the buyer route used the real list, so
    // the two content hashes could never match BY CONSTRUCTION and no deal could ever be accepted.
    // Both routes now hash exactly what `loadCanonicalTerms` returns.
    const contentHash = await computeCanonicalContentHash(sql, context.offer.licenseTermVersionId);
    if (!contentHash) {
      return NextResponse.json({ ok: false, error: 'Licence terms could not be loaded for this offer.' }, { status: 409 });
    }

    await recordCreatorAcceptance(sql, {
      // The tenant id is not on CreatorOfferView; reuse the demo tenant via the acceptance route's
      // own session tenant instead of guessing.
      tenantId: record!.session.tenantId,
      licenseTermVersionId: context.offer.licenseTermVersionId,
      typedName: body.typedName,
      contentHash,
    });
    await acceptOffer(sql, context.offer.offerId, `creator:${context.offer.creatorHandle}`);

    return NextResponse.json({ ok: true, contentHash });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
