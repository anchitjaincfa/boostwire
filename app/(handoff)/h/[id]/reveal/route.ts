/**
 * THE credential reveal. This is the single place in the entire product where a TikTok spark code
 * (or other authorization credential) can ever leave the database.
 *
 * Every rule from `lib/auth.ts` is enforced here, in order, via `authorizeReveal()`:
 *   1. a signed-in session (`not_authenticated`)
 *   2. that session's user is an enrolled `destination_member` — a forwarded link grants nothing
 *      (`not_destination_member`)
 *   3. the licence has been accepted by BOTH parties (`licence_not_accepted`)
 *   4. no open SEV-0/SEV-1 incident on this licence/asset (`blocked_by_incident`)
 *   5. a fresh step-up challenge, WALL-clock timed (`step_up_required`)
 *
 * POST only. There is deliberately no GET handler with a 200 path — a navigable GET would replay
 * the credential on refresh, back-navigation, a link preview crawler, or a CDN/back-forward cache.
 * `CREDENTIAL_ROUTE_HEADERS` is applied to every response this route can produce, allowed or
 * denied, so a denial explanation can never itself be cached either.
 *
 * The credential is returned ONLY in this JSON body: never appended to a URL, never written into
 * `audit_event.detail`, never logged. `credential_reveal` records that a reveal happened (who, when,
 * which authorization) — never the value.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { getSession, isStepUpFresh, consumeStepUp } from '@/lib/session';
import { authorizeReveal, isDestinationMember, revealWatermark, DENIAL_MESSAGE, CREDENTIAL_ROUTE_HEADERS } from '@/lib/auth';
import { systemWallClock } from '@/lib/contract/clock';
import {
  loadHandoff,
  loadBlockingIncidentSeverities,
  loadLicenceAcceptance,
  fetchCredentialForReveal,
  recordCredentialReveal,
  markRevealed,
} from '@/lib/handoff-data';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  let sql: ReturnType<typeof getSql>;
  try {
    sql = getSql();
  } catch {
    return NextResponse.json(
      { allowed: false, error: 'Boostwire could not reach its database. Try again shortly.' },
      { status: 503, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  }

  try {
    const record = await getSession(sql);
    const handoff = await loadHandoff(sql, id);
    if (!handoff) {
      return NextResponse.json(
        { allowed: false, error: 'This handoff does not exist.' },
        { status: 404, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }
    if (!handoff.authorizationId) {
      return NextResponse.json(
        { allowed: false, error: 'No authorization has been submitted for this handoff yet.' },
        { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    const isMember = record ? await isDestinationMember(sql, record.session.userId, handoff.destinationId) : false;
    const licenceAcceptedByBothParties = await loadLicenceAcceptance(sql, handoff.licenseTermVersionId);
    const blockingIncidentSeverities = await loadBlockingIncidentSeverities(
      sql,
      handoff.tenantId,
      handoff.licenseTermId,
      handoff.licensedAssetId,
    );

    const decision = authorizeReveal({
      session: record?.session ?? null,
      destinationId: handoff.destinationId,
      licenceAcceptedByBothParties,
      stepUpVerifiedAt: record?.stepUpVerifiedAt ?? null,
      blockingIncidentSeverities,
      isMember,
      // Both of these were loaded but never consulted, so a revoked handoff or a revoked platform
      // grant still released a credential. Revocation now gates the release.
      handoffState: handoff.state,
      authorizationRevokedAt: handoff.platformRevokedAt ?? null,
    });

    if (!decision.allowed) {
      const denial = decision.denial!;
      return NextResponse.json(
        { allowed: false, denial, error: DENIAL_MESSAGE[denial] },
        { status: denial === 'not_authenticated' ? 401 : 403, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    // Re-check freshness explicitly (authorizeReveal already does this, but a second, obvious gate
    // here makes it impossible for a future edit to this file to accidentally bypass it).
    if (!isStepUpFresh(record!.stepUpVerifiedAt)) {
      return NextResponse.json(
        { allowed: false, denial: 'step_up_required', error: DENIAL_MESSAGE.step_up_required },
        { status: 403, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    const credential = await fetchCredentialForReveal(sql, handoff.authorizationId);
    if (credential === null) {
      return NextResponse.json(
        { allowed: false, error: 'No credential is on file for this authorization.' },
        { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    const watermark = revealWatermark({
      userEmail: record!.email,
      destinationLegalEntity: handoff.destinationLegalEntity,
      adAccountId: handoff.adAccountIds.join(', ') || 'unassigned',
      at: systemWallClock.now(),
    });

    await recordCredentialReveal(sql, {
      tenantId: handoff.tenantId,
      authorizationId: handoff.authorizationId,
      destinationId: handoff.destinationId,
      revealedTo: record!.session.userId,
    });
    await markRevealed(sql, handoff.id);

    // Step-up authorises exactly ONE reveal. Without consuming it here, a single re-authentication
    // silently licensed unlimited reveals for the whole TTL window.
    await consumeStepUp(sql, record!.session.userId);

    return NextResponse.json(
      { allowed: true, credential, watermark, method: handoff.authorizationMethod },
      { status: 200, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { allowed: false, error: 'Boostwire could not complete this reveal. Nothing was released.' },
      { status: 500, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  }
}

/**
 * Explicit 405 for GET. A route handler that only exports POST already gets this behaviour from
 * Next.js by default; this is here so the contract requirement is unmistakable in the source and
 * so the "no credential in a response headers" guarantee holds on this path too.
 */
export function GET() {
  return NextResponse.json(
    { error: 'method_not_allowed', detail: 'Credential reveal must be a POST — a GET here would replay on refresh.' },
    { status: 405, headers: { ...CREDENTIAL_ROUTE_HEADERS, Allow: 'POST' } },
  );
}
