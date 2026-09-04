/**
 * Buyer-side licence acceptance. Requires a signed-in destination member (forwarding this URL to
 * someone not on the destination grants them nothing — same rule as the reveal route). Writes an
 * `acceptance_record` typed-name + content-hash row; does NOT itself unlock the credential, that
 * still separately requires `authorizeReveal()` at `/reveal` (both-party acceptance is only ONE of
 * its checks).
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { isDestinationMember } from '@/lib/auth';
import { loadHandoff, recordAcceptance } from '@/lib/handoff-data';
import { computeContentHash } from '@/lib/terms-hash';

const Body = z.object({ typedName: z.string().trim().min(2).max(200) });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let typedName: string;
  try {
    ({ typedName } = Body.parse(await request.json()));
  } catch {
    return NextResponse.json({ ok: false, error: 'Type your full legal name to accept.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    if (!record) {
      return NextResponse.json({ ok: false, error: 'Sign in with the account this handoff was issued to.' }, { status: 401 });
    }

    const handoff = await loadHandoff(sql, id);
    if (!handoff) return NextResponse.json({ ok: false, error: 'Handoff not found.' }, { status: 404 });

    const isMember = await isDestinationMember(sql, record.session.userId, handoff.destinationId);
    if (!isMember) {
      return NextResponse.json(
        { ok: false, error: 'Your account is not enrolled on this destination — forwarding the link does not grant access.' },
        { status: 403 },
      );
    }

    if (!handoff.licenseTermVersionId) {
      return NextResponse.json(
        { ok: false, error: 'Licence terms have not been drafted for this handoff yet.' },
        { status: 409 },
      );
    }

    const controls = await sql<{ constraint_json: unknown }[]>`
      select constraint_json from compiled_control where license_term_version_id = ${handoff.licenseTermVersionId}
    `;
    const contentHash = computeContentHash({
      licenseTermVersionId: handoff.licenseTermVersionId,
      windowStart: handoff.windowStart,
      windowEnd: handoff.windowEnd,
      priceUsd: handoff.priceUsd,
      destinationLegalEntity: handoff.destinationLegalEntity,
      adAccountIds: handoff.adAccountIds,
      compiledControls: controls.map((c) => c.constraint_json),
    });

    await recordAcceptance(sql, {
      tenantId: handoff.tenantId,
      licenseTermVersionId: handoff.licenseTermVersionId,
      party: 'buyer',
      typedName,
      contentHash,
    });

    return NextResponse.json({ ok: true, contentHash });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
