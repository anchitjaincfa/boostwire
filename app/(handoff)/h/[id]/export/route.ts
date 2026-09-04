/**
 * Launch manifest export. Uses `toLaunchManifestCsv()` from `lib/queries/serializers.ts` — its type,
 * `LaunchManifestRow`, has no field for a credential, so there is no code path by which one could
 * be added to this file without a type error. Requires a signed-in destination member; does NOT
 * require step-up, because this export can never carry the credential.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { isDestinationMember, CREDENTIAL_ROUTE_HEADERS } from '@/lib/auth';
import { toLaunchManifestCsv } from '@/lib/queries/serializers';
import { loadHandoff, loadAttestationsForSubject, toManifestRow } from '@/lib/handoff-data';
import { assess } from '@/lib/contract/attestation';
import { getDemoNow } from '@/lib/clock-server';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  try {
    const sql = getSql();
    const record = await getSession(sql);
    if (!record) {
      return new NextResponse('Sign in with the account this handoff was issued to.', {
        status: 401,
        headers: { ...CREDENTIAL_ROUTE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const handoff = await loadHandoff(sql, id);
    if (!handoff) {
      return new NextResponse('Handoff not found.', { status: 404, headers: CREDENTIAL_ROUTE_HEADERS });
    }
    if (handoff.destinationMismatch) {
      return new NextResponse('Data-integrity error on this handoff — contact your desk before continuing.', {
        status: 409,
        headers: { ...CREDENTIAL_ROUTE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const isMember = await isDestinationMember(sql, record.session.userId, handoff.destinationId);
    if (!isMember) {
      return new NextResponse('Your account is not enrolled on this destination.', {
        status: 403,
        headers: { ...CREDENTIAL_ROUTE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    let buyerWindow: { start: string | null; end: string | null } = { start: null, end: null };
    if (handoff.authorizationId) {
      const attestations = await loadAttestationsForSubject(sql, handoff.tenantId, handoff.authorizationId);
      const demoNow = await getDemoNow(sql, handoff.tenantId);
      const startAssessment = assess('authorization.window_start', attestations, demoNow);
      const endAssessment = assess('authorization.window_end', attestations, demoNow);
      buyerWindow = {
        start: (startAssessment.buyer?.attestation.normalizedValue as string | undefined) ?? null,
        end: (endAssessment.buyer?.attestation.normalizedValue as string | undefined) ?? null,
      };
    }

    const csv = toLaunchManifestCsv([toManifestRow(handoff, buyerWindow)]);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        ...CREDENTIAL_ROUTE_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="boostwire-launch-manifest-${id}.csv"`,
      },
    });
  } catch {
    return new NextResponse('Boostwire could not reach its database. Try again shortly.', {
      status: 503,
      headers: { ...CREDENTIAL_ROUTE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
