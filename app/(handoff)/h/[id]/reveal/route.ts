/**
 * THE credential reveal. This is the single place in the entire product where a TikTok spark code
 * (or other authorization credential) can ever leave the database.
 *
 * Rebuilt after an adversarial security review found six critical holes in this path — each fix is
 * called out below with the CRITICAL number from that review:
 *
 *   CRITICAL 1 — `loadHandoff` is now the ONE query that joins handoff -> license_term ->
 *     advertiser_destination -> authorization_grant, and this route refuses outright (never picks a
 *     side) when `handoff.destinationMismatch` is true.
 *   CRITICAL 2 — `assessReleaseCoverage` (lib/handoff-coverage.ts) runs the real `evaluateCoverage()`
 *     engine and blocks on a broken edge or an unproven authorization window, not just on incident
 *     severity.
 *   CRITICAL 3 — `loadBlockingIncidentSeverities` now matches `incident.governed_subject_type` /
 *     `governed_subject_id` exactly.
 *   CRITICAL 6 — the credential is decrypted via `lib/credential-crypto.ts` (real AES-256-GCM), not
 *     read back as plaintext.
 *   ALSO — step-up is bound to THIS handoff and consumed atomically, in the same transaction that
 *     fetches the credential, via `consumeStepUp()`.
 *
 * Every rule from `lib/auth.ts` is still enforced via `authorizeReveal()`:
 *   1. a signed-in session (`not_authenticated`)
 *   2. destination membership (`not_destination_member`) — a forwarded link grants nothing
 *   3. the licence accepted by BOTH parties, on the SAME snapshot (`licence_not_accepted`)
 *   4. the handoff itself has not been revoked (`handoff_revoked`)
 *   5. the platform authorization has not been revoked (`authorization_revoked`)
 *   6. no open SEV-0/SEV-1 incident scoped to this asset/authorization/destination (`blocked_by_incident`)
 *   7. a fresh, handoff-bound step-up challenge (`step_up_required`)
 *
 * POST only. There is deliberately no GET handler with a 200 path — a navigable GET would replay
 * the credential on refresh, back-navigation, a link preview crawler, or a CDN/back-forward cache.
 * `CREDENTIAL_ROUTE_HEADERS` is applied to every response this route can produce, allowed or
 * denied, so a denial explanation can never itself be cached either.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';
import { getSession, isStepUpFresh, consumeStepUp } from '@/lib/session';
import {
  authorizeReveal,
  isDestinationMember,
  revealWatermark,
  DENIAL_MESSAGE,
  CREDENTIAL_ROUTE_HEADERS,
} from '@/lib/auth';
import { systemWallClock } from '@/lib/contract/clock';
import {
  loadHandoff,
  loadBlockingIncidentSeverities,
  loadLicenceAcceptance,
  fetchCredentialForReveal,
  recordCredentialReveal,
  markRevealed,
} from '@/lib/handoff-data';
import { loadCoverageForHandoff, assessReleaseCoverage } from '@/lib/handoff-coverage';
import { getDemoNow } from '@/lib/clock-server';
import { CredentialEncryptionNotConfiguredError, CredentialDecryptionError, type DecryptedCredential } from '@/lib/credential-crypto';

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

    // CRITICAL 1 — never pick a side when the handoff and its licence term disagree about which
    // destination this is. Refuse unconditionally; this is a data-integrity error, not a denial.
    if (handoff.destinationMismatch) {
      return NextResponse.json(
        {
          allowed: false,
          error:
            'Data-integrity error: this handoff\'s destination does not match its licence term\'s destination. Nothing can be released until this is corrected.',
        },
        { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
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
    const blockingIncidentSeverities = await loadBlockingIncidentSeverities(sql, handoff.tenantId, {
      licensedAssetId: handoff.licensedAssetId,
      authorizationId: handoff.authorizationId,
      destinationId: handoff.destinationId,
    });

    const decision = authorizeReveal({
      session: record?.session ?? null,
      destinationId: handoff.destinationId,
      licenceAcceptedByBothParties,
      stepUpVerifiedAt: record?.stepUpVerifiedAt ?? null,
      blockingIncidentSeverities,
      isMember,
      handoffState: handoff.state,
      authorizationRevokedAt: handoff.platformRevokedAt,
    });

    if (!decision.allowed) {
      const denial = decision.denial!;
      return NextResponse.json(
        { allowed: false, denial, error: DENIAL_MESSAGE[denial] },
        { status: denial === 'not_authenticated' ? 401 : 403, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    // CRITICAL 2 — coverage gate. Runs the real engine; see lib/handoff-coverage.ts for exactly what
    // this does and does not require pre-launch.
    const demoNow = await getDemoNow(sql, handoff.tenantId);
    const coverage = await loadCoverageForHandoff(sql, handoff, demoNow);
    if (coverage) {
      const releaseDecision = assessReleaseCoverage(coverage);
      if (!releaseDecision.allowed) {
        return NextResponse.json(
          {
            allowed: false,
            denial: 'blocked_by_incident',
            error: releaseDecision.blockingEdge
              ? `Blocked by the rights-coverage engine: ${releaseDecision.blockingEdge.explain}`
              : 'Blocked by the rights-coverage engine: the licence chain for this asset is not currently provable.',
          },
          { status: 403, headers: CREDENTIAL_ROUTE_HEADERS },
        );
      }
    }

    // Re-check step-up freshness explicitly (authorizeReveal already does this against the same
    // fields, but a second, obvious gate here makes it impossible for a future edit to this file to
    // accidentally bypass it) before spending the single-use challenge.
    if (!record || !isStepUpFresh(record.stepUpVerifiedAt, record.stepUpHandoffId, handoff.id)) {
      return NextResponse.json(
        { allowed: false, denial: 'step_up_required', error: DENIAL_MESSAGE.step_up_required },
        { status: 403, headers: CREDENTIAL_ROUTE_HEADERS },
      );
    }

    // ALSO — consume the step-up challenge and fetch the credential in the SAME transaction, so
    // there is no window in which a second concurrent request could ride the same challenge.
    const sessionId = record.id;
    const revealedTo = record.session.userId;
    let credential: DecryptedCredential;
    try {
      credential = await sql.begin(async (rawTx) => {
        // `sql.begin()` yields a TransactionSql, which is structurally narrower than Sql. Every
        // helper below is transaction-safe by design, so widen once here rather than at each call.
        const tx = rawTx as unknown as typeof sql;
        const consumed = await consumeStepUp(tx, { sessionId, handoffId: handoff.id });
        if (!consumed) {
          // Lost a race, or the challenge expired between the check above and here.
          throw new StepUpRaceError();
        }
        // Re-check revocation fresh, inside the transaction, immediately before releasing.
        const [fresh] = await tx<{ platform_revoked_at: string | null; state: string }[]>`
          select ag.platform_revoked_at, h.state
            from handoff h
            join authorization_grant ag on ag.id = ${handoff.authorizationId}
           where h.id = ${handoff.id}
           limit 1
        `;
        if (!fresh || fresh.state === 'revoked' || fresh.platform_revoked_at !== null) {
          throw new StepUpRaceError();
        }
        const decrypted = await fetchCredentialForReveal(tx, handoff.authorizationId!);
        if (decrypted === null) throw new NoCredentialError();

        await recordCredentialReveal(tx, {
          tenantId: handoff.tenantId,
          authorizationId: handoff.authorizationId!,
          destinationId: handoff.destinationId,
          revealedTo,
        });
        await markRevealed(tx, handoff.id);
        return decrypted;
      });
    } catch (err) {
      if (err instanceof StepUpRaceError) {
        return NextResponse.json(
          { allowed: false, denial: 'step_up_required', error: DENIAL_MESSAGE.step_up_required },
          { status: 403, headers: CREDENTIAL_ROUTE_HEADERS },
        );
      }
      if (err instanceof NoCredentialError) {
        return NextResponse.json(
          { allowed: false, error: 'No credential is on file for this authorization.' },
          { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
        );
      }
      if (err instanceof CredentialEncryptionNotConfiguredError) {
        return NextResponse.json(
          { allowed: false, error: 'Credential encryption is not configured on this deployment. Nothing can be revealed until it is.' },
          { status: 503, headers: CREDENTIAL_ROUTE_HEADERS },
        );
      }
      if (err instanceof CredentialDecryptionError) {
        return NextResponse.json(
          { allowed: false, error: err.message },
          { status: 409, headers: CREDENTIAL_ROUTE_HEADERS },
        );
      }
      throw err;
    }

    const watermark = revealWatermark({
      userEmail: record.email,
      destinationLegalEntity: handoff.destinationLegalEntity,
      adAccountId: handoff.adAccountIds.join(', ') || 'unassigned',
      at: systemWallClock.now(),
    });

    return NextResponse.json(
      {
        allowed: true,
        credential: credential.value,
        // Seeded demo values are deliberately non-functional. Saying so is the whole posture of
        // this product: never present something as a working credential when it is not.
        isDemoPlaceholder: credential.isDemoPlaceholder,
        watermark,
        method: handoff.authorizationMethod,
      },
      { status: 200, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { allowed: false, error: 'Boostwire could not complete this reveal. Nothing was released.' },
      { status: 500, headers: CREDENTIAL_ROUTE_HEADERS },
    );
  }
}

class StepUpRaceError extends Error {}
class NoCredentialError extends Error {}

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
