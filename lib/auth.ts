/**
 * Authentication and credential access control.
 *
 * The rule that shapes this whole file (Codex round 2, Q5):
 *   "Require an authenticated user who is explicitly assigned to the destination; FORWARDED LINKS
 *    MUST NOT GRANT ACCESS."
 *
 * A shortlist token is a public, bearer link and grants a read-only proposal view with NO
 * credentials. A handoff is different in kind, not degree: it requires an enrolled account that is
 * a member of the destination, plus a fresh step-up challenge, and it is authorised per-reveal.
 *
 * NOTE the clock discipline: every expiry here uses the WALL clock. Advancing the demo clock in the
 * time-travel simulator must never expire a session, an invite, or a step-up challenge
 * (Codex round 4, W3<->W6).
 */
import 'server-only';
import { createHash, randomBytes, timingSafeEqual, scrypt as _scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import type { Sql } from 'postgres';
import { systemWallClock, type WallInstant } from '@/lib/contract/clock';

const scrypt = promisify(_scrypt) as (p: string, s: Buffer, k: number) => Promise<Buffer>;

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 30 * 60 * 1000;
/**
 * Step-up is short by design AND single-use: it authorises ONE reveal, not a session and not a
 * window of reveals. The route clears `session.step_up_at` immediately after a successful reveal,
 * so a second reveal needs a fresh challenge. Without that, one re-auth silently licensed unlimited
 * reveals for three minutes.
 */
export const STEP_UP_TTL_MS = 3 * 60 * 1000;

export type Role = 'admin' | 'operator' | 'creator' | 'buyer';

export interface Session {
  userId: string;
  tenantId: string;
  role: Role;
  expiresAt: WallInstant;
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(plain, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(plain, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// ---------------------------------------------------------------------------
// Tokens — stored hashed, so a database read never yields a usable token.
// ---------------------------------------------------------------------------
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// ---------------------------------------------------------------------------
// Destination membership — the control that makes a forwarded link worthless.
// ---------------------------------------------------------------------------
export async function isDestinationMember(
  sql: Sql,
  userId: string,
  destinationId: string,
): Promise<boolean> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from destination_member
     where user_id = ${userId} and destination_id = ${destinationId}
  `;
  return (row?.n ?? 0) > 0;
}

export type RevealDenial =
  | 'not_authenticated'
  | 'not_destination_member'
  | 'licence_not_accepted'
  | 'step_up_required'
  | 'blocked_by_incident'
  | 'handoff_revoked'
  | 'authorization_revoked';

export interface RevealContext {
  session: Session | null;
  destinationId: string;
  licenceAcceptedByBothParties: boolean;
  stepUpVerifiedAt: WallInstant | null;
  /** A SEV-0 incident freezes every credential reveal on the deal. */
  blockingIncidentSeverities: readonly string[];
  isMember: boolean;
  /**
   * Both were previously LOADED but not CONSULTED, which meant a revoked handoff or a revoked
   * platform grant still released a credential. Revocation is the whole point of the product;
   * it has to gate the one action that hands the credential out.
   */
  handoffState: 'issued' | 'revealed' | 'awaiting_verification' | 'import_verified' | 'revoked';
  authorizationRevokedAt: string | null;
}

/**
 * The single authorisation decision for revealing a credential.
 * Returns a REASON on denial so the UI can explain rather than just refuse.
 */
export function authorizeReveal(ctx: RevealContext, now: WallInstant = systemWallClock.now()): {
  allowed: boolean;
  denial?: RevealDenial;
} {
  if (!ctx.session) return { allowed: false, denial: 'not_authenticated' };
  if (!ctx.isMember) return { allowed: false, denial: 'not_destination_member' };
  if (ctx.handoffState === 'revoked') return { allowed: false, denial: 'handoff_revoked' };
  if (ctx.authorizationRevokedAt !== null) return { allowed: false, denial: 'authorization_revoked' };
  if (!ctx.licenceAcceptedByBothParties) return { allowed: false, denial: 'licence_not_accepted' };
  if (ctx.blockingIncidentSeverities.includes('SEV_0') || ctx.blockingIncidentSeverities.includes('SEV_1')) {
    return { allowed: false, denial: 'blocked_by_incident' };
  }
  if (
    ctx.stepUpVerifiedAt === null ||
    Date.parse(now) - Date.parse(ctx.stepUpVerifiedAt) > STEP_UP_TTL_MS
  ) {
    return { allowed: false, denial: 'step_up_required' };
  }
  return { allowed: true };
}

export const DENIAL_MESSAGE: Record<RevealDenial, string> = {
  not_authenticated: 'Sign in with the account this handoff was issued to.',
  not_destination_member:
    'This handoff is bound to a specific advertiser destination. Your account is not enrolled on it — forwarding the link does not grant access.',
  licence_not_accepted:
    'The licence has not been accepted by both the creator and the advertiser. Nothing can be released until it is.',
  step_up_required: 'Confirm your password again to reveal this authorization.',
  handoff_revoked:
    'This handoff has been revoked. Nothing further can be released against it — ask the desk to issue a new one.',
  authorization_revoked:
    'The creator has revoked this platform authorization. The credential would no longer work, and releasing it would misrepresent the rights position.',
  blocked_by_incident:
    'An open rights incident is blocking release on this deal. Resolve it before revealing the authorization.',
};

/**
 * Headers required on every route that can carry a credential.
 * Codex round 2: "Codes rendered into server HTML can remain in browser, CDN, back-forward, or
 * service-worker caches."
 */
export const CREDENTIAL_ROUTE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, private, max-age=0, must-revalidate',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  Pragma: 'no-cache',
};

/**
 * A watermark rendered onto the reveal surface. It deters casual screenshot sharing by making the
 * recipient identifiable. It does NOT prevent screenshots, and the UI says so.
 */
export function revealWatermark(input: {
  userEmail: string;
  destinationLegalEntity: string;
  adAccountId: string;
  at: WallInstant;
}): string {
  return `${input.userEmail} · ${input.destinationLegalEntity} · acct ${input.adAccountId} · ${input.at}`;
}
