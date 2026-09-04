/**
 * Buyer import verification. Delivery is NOT "we handed over a code" — it is the buyer confirming
 * the post is live in the NAMED ad account and attesting the platform window dates they actually
 * see, with an optional evidence upload. Writes `attestation` rows with `attestingParty: 'buyer'`
 * and `observedAt` = when they say they SAW it (a field on the form), never when they happened to
 * submit — freshness is measured from `observedAt`, not `recordedAt` (see
 * `lib/contract/attestation.ts`).
 *
 * Honors the outbox seam guard from `lib/contract/events.ts`: any state mutation that could change
 * coverage writes an `outbox_event` row alongside it.
 */
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSql } from '@/lib/db';
import { getSession } from '@/lib/session';
import { isDestinationMember } from '@/lib/auth';
import {
  loadHandoff,
  writeAttestation,
  markImportVerified,
  storeEvidenceArtifact,
  writeOutboxEvent,
} from '@/lib/handoff-data';
import { getDemoNow } from '@/lib/clock-server';

const Fields = z.object({
  isLive: z.enum(['true', 'false']),
  windowStart: z.string().min(1),
  windowEnd: z.string().min(1),
  observedAt: z.string().min(1),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  try {
    const sql = getSql();
    const record = await getSession(sql);
    if (!record) {
      return NextResponse.json({ ok: false, error: 'Sign in with the account this handoff was issued to.' }, { status: 401 });
    }

    const handoff = await loadHandoff(sql, id);
    if (!handoff) return NextResponse.json({ ok: false, error: 'Handoff not found.' }, { status: 404 });
    if (handoff.destinationMismatch) {
      return NextResponse.json(
        { ok: false, error: 'Data-integrity error on this handoff — contact your desk before continuing.' },
        { status: 409 },
      );
    }
    if (!handoff.authorizationId) {
      return NextResponse.json({ ok: false, error: 'No authorization exists yet for this handoff.' }, { status: 409 });
    }

    const isMember = await isDestinationMember(sql, record.session.userId, handoff.destinationId);
    if (!isMember) {
      return NextResponse.json(
        { ok: false, error: 'Your account is not enrolled on this destination — forwarding the link does not grant access.' },
        { status: 403 },
      );
    }

    const form = await request.formData();
    const parsed = Fields.safeParse({
      isLive: form.get('isLive'),
      windowStart: form.get('windowStart'),
      windowEnd: form.get('windowEnd'),
      observedAt: form.get('observedAt'),
    });
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Confirm the post is live and provide both window dates you observed.' }, { status: 400 });
    }
    const { isLive, windowStart, windowEnd, observedAt } = parsed.data;

    let evidenceArtifactId: string | null = null;
    const file = form.get('evidence');
    if (file instanceof File && file.size > 0) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      evidenceArtifactId = await storeEvidenceArtifact(sql, {
        tenantId: handoff.tenantId,
        sha256,
        filename: file.name || 'evidence',
        contentType: file.type || 'application/octet-stream',
        byteSize: bytes.byteLength,
        uploadedBy: `user:${record.session.userId}`,
      });
    }

    const demoNow = await getDemoNow(sql, handoff.tenantId);
    const attestorId = `buyer:${record.email}`;
    const method = evidenceArtifactId ? 'document' : 'typed_attestation';

    await writeAttestation(sql, {
      tenantId: handoff.tenantId,
      subjectId: handoff.authorizationId,
      claimKey: 'authorization.window_start',
      normalizedValue: windowStart,
      attestingParty: 'buyer',
      attestorId,
      recordedByActorId: `user:${record.session.userId}`,
      method,
      evidenceRef: evidenceArtifactId,
      observedAt,
      recordedAt: demoNow,
    });
    await writeAttestation(sql, {
      tenantId: handoff.tenantId,
      subjectId: handoff.authorizationId,
      claimKey: 'authorization.window_end',
      normalizedValue: windowEnd,
      attestingParty: 'buyer',
      attestorId,
      recordedByActorId: `user:${record.session.userId}`,
      method,
      evidenceRef: evidenceArtifactId,
      observedAt,
      recordedAt: demoNow,
    });
    await writeAttestation(sql, {
      tenantId: handoff.tenantId,
      subjectId: handoff.authorizationId,
      claimKey: 'flight.is_delivering',
      normalizedValue: isLive === 'true',
      attestingParty: 'buyer',
      attestorId,
      recordedByActorId: `user:${record.session.userId}`,
      method,
      evidenceRef: evidenceArtifactId,
      observedAt,
      recordedAt: demoNow,
    });

    if (isLive === 'true') {
      await markImportVerified(sql, handoff.id, evidenceArtifactId);
    }

    await writeOutboxEvent(sql, {
      tenantId: handoff.tenantId,
      type: 'evidence.recorded',
      scopeAssetIds: [handoff.licensedAssetId],
      payload: { source: 'handoff.attest', handoffId: handoff.id, isLive: isLive === 'true' },
      evaluateAsOf: demoNow,
    });

    return NextResponse.json({ ok: true, importVerified: isLive === 'true' });
  } catch {
    return NextResponse.json({ ok: false, error: 'Boostwire could not record this attestation. Try again shortly.' }, { status: 503 });
  }
}

export function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405, headers: { Allow: 'POST' } });
}
