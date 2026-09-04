/**
 * Creator submits their platform authorization (spark code, video-request grant, etc.) and attests
 * the window dates they granted. This is the ONLY place a credential is ever written INTO Boostwire
 * — never read back out here. `attestingParty: 'creator'`, `observedAt` = when they say they
 * granted it (a form field), not when they clicked submit.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireCreatorOffer, recordAuthorizationGrant, writeCreatorWindowAttestation } from '@/lib/creator-data';
import { getDemoNow } from '@/lib/clock-server';
import { CredentialEncryptionNotConfiguredError } from '@/lib/credential-crypto';

const Body = z.object({
  method: z.enum(['spark_code', 'video_request', 'account_level', 'off_platform', 'direct_sync']),
  credential: z.string().trim().max(500).optional(),
  windowStart: z.string().min(1),
  windowEnd: z.string().min(1),
  grantedAt: z.string().min(1),
});

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return NextResponse.json({ ok: false, error: 'Fill in the authorization method and the window you granted.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    const record = await getSession(sql);
    const context = await requireCreatorOffer(sql, record?.session ?? null);
    if (!context) {
      return NextResponse.json({ ok: false, error: 'Sign in from your offer link to do this.' }, { status: 401 });
    }
    if (!context.offer.creatorAccepted) {
      return NextResponse.json({ ok: false, error: 'Accept the licence terms before submitting authorization.' }, { status: 409 });
    }
    if (!context.offer.licenseTermId) {
      return NextResponse.json({ ok: false, error: 'No licence term exists yet for this offer.' }, { status: 409 });
    }

    const authorizationId = await recordAuthorizationGrant(sql, {
      tenantId: record!.session.tenantId,
      licenseTermId: context.offer.licenseTermId,
      method: body.method,
      credential: body.credential && body.credential.length > 0 ? body.credential : null,
    });

    const demoNow = await getDemoNow(sql, record!.session.tenantId);
    const attestorId = `creator:${context.offer.creatorHandle}`;
    await writeCreatorWindowAttestation(sql, {
      tenantId: record!.session.tenantId,
      authorizationId,
      claimKey: 'authorization.window_start',
      normalizedValue: body.windowStart,
      attestorId,
      observedAt: body.grantedAt,
      recordedAt: demoNow,
    });
    await writeCreatorWindowAttestation(sql, {
      tenantId: record!.session.tenantId,
      authorizationId,
      claimKey: 'authorization.window_end',
      normalizedValue: body.windowEnd,
      attestorId,
      observedAt: body.grantedAt,
      recordedAt: demoNow,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CredentialEncryptionNotConfiguredError) {
      return NextResponse.json(
        { ok: false, error: 'Credential encryption is not configured on this deployment — nothing was stored. Contact an operator.' },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: 'Boostwire could not reach its database. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
