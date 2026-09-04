/**
 * Session, magic-link and step-up primitives for the buyer handoff and creator portal.
 *
 * CLOCK DISCIPLINE — this is the single most important rule in this file: every expiry here
 * (`session.expires_at`, `magic_link.expires_at`, `session.step_up_at` freshness) is computed
 * against the WALL clock (`lib/contract/clock.ts#systemWallClock`), never the tenant's demo clock.
 * Advancing the time-travel simulator must not expire a login session, a signed invite, or a
 * step-up challenge — see the seam guard in `lib/auth.ts`.
 *
 * Tokens are never stored in the clear: `newToken()`/`hashToken()` from `lib/auth.ts` are the only
 * way a bearer value is minted or compared, so a database read (or a leaked backup) never yields a
 * usable token.
 */
import 'server-only';
import { cookies } from 'next/headers';
import type { Sql } from 'postgres';
import {
  newToken,
  hashToken,
  SESSION_TTL_MS,
  INVITE_TTL_MS,
  STEP_UP_TTL_MS,
  type Session,
  type Role,
} from '@/lib/auth';
import { systemWallClock, asWall, wallMs, type WallInstant } from '@/lib/contract/clock';

export const SESSION_COOKIE = 'bw_session';

const COOKIE_BASE = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export interface SessionRecord {
  /** The `session` row id — needed to mark step-up verified against the SAME row. */
  id: string;
  session: Session;
  stepUpVerifiedAt: WallInstant | null;
  /** Which handoff the current step-up challenge (if any) was minted for. See `isStepUpFresh`. */
  stepUpHandoffId: string | null;
  email: string;
  displayName: string;
}

// ---------------------------------------------------------------------------
// Cookie plumbing
// ---------------------------------------------------------------------------
async function readSessionCookie(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(SESSION_COOKIE)?.value ?? null;
  } catch {
    return null;
  }
}

async function setSessionCookie(token: string, expiresAt: WallInstant): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, { ...COOKIE_BASE, expires: new Date(expiresAt) });
}

export async function clearSessionCookie(): Promise<void> {
  try {
    const store = await cookies();
    store.delete(SESSION_COOKIE);
  } catch {
    // Route handlers on some runtimes disallow cookie writes outside a response — best effort.
  }
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

/**
 * Loads the caller's session from the `bw_session` cookie. Returns null on any failure — a
 * missing cookie, an unknown/expired token, or a database error — so a broken connection reads as
 * "signed out", never as a 500.
 */
export async function getSession(sql: Sql): Promise<SessionRecord | null> {
  const token = await readSessionCookie();
  if (!token) return null;
  const tokenHash = hashToken(token);
  const now = systemWallClock.now();
  try {
    const [row] = await sql<
      {
        id: string;
        tenant_id: string;
        user_id: string;
        role: Role;
        email: string;
        display_name: string;
        expires_at: string;
        step_up_at: string | null;
        step_up_handoff_id: string | null;
      }[]
    >`
      select s.id, s.tenant_id, s.user_id, u.role, u.email, u.display_name,
             s.expires_at, s.step_up_at, s.step_up_handoff_id
        from session s
        join app_user u on u.id = s.user_id
       where s.token_hash = ${tokenHash}
    `;
    if (!row) return null;
    if (wallMs(asWall(row.expires_at)) <= wallMs(now)) return null;
    return {
      id: row.id,
      session: {
        userId: row.user_id,
        tenantId: row.tenant_id,
        role: row.role,
        expiresAt: asWall(row.expires_at),
      },
      stepUpVerifiedAt: row.step_up_at ? asWall(row.step_up_at) : null,
      stepUpHandoffId: row.step_up_handoff_id,
      email: row.email,
      displayName: row.display_name,
    };
  } catch {
    return null;
  }
}

/** Creates a session row and sets the cookie. Expiry is WALL time, `SESSION_TTL_MS` out. */
export async function createSession(sql: Sql, userId: string, tenantId: string): Promise<void> {
  const { token, hash } = newToken();
  const expiresAt = asWall(new Date(wallMs(systemWallClock.now()) + SESSION_TTL_MS).toISOString());
  await sql`
    insert into session (tenant_id, user_id, token_hash, expires_at)
    values (${tenantId}, ${userId}, ${hash}, ${expiresAt})
  `;
  await setSessionCookie(token, expiresAt);
}

export async function destroySession(sql: Sql): Promise<void> {
  const token = await readSessionCookie();
  if (token) {
    try {
      await sql`delete from session where token_hash = ${hashToken(token)}`;
    } catch {
      // ignore — cookie clear below still signs the browser out
    }
  }
  await clearSessionCookie();
}

/**
 * Records that the caller just re-proved their identity (password re-entry), SCOPED to one
 * handoff. This authorises exactly one reveal, on exactly the handoff named here — not a session,
 * and not "any reveal for the next three minutes" (an adversarial review found the earlier,
 * session-wide version let one password re-entry authorise a reveal on ANY handoff the member
 * happened to have access to during the freshness window).
 */
export async function markStepUpVerified(sql: Sql, sessionId: string, handoffId: string): Promise<WallInstant> {
  const now = systemWallClock.now();
  await sql`update session set step_up_at = ${now}, step_up_handoff_id = ${handoffId} where id = ${sessionId}`;
  return now;
}

/** Freshness AND scope: a step-up minted for a different handoff never reads as fresh here. */
export function isStepUpFresh(
  stepUpVerifiedAt: WallInstant | null,
  stepUpHandoffId: string | null,
  handoffId: string,
  now: WallInstant = systemWallClock.now(),
): boolean {
  return (
    stepUpVerifiedAt !== null &&
    stepUpHandoffId === handoffId &&
    wallMs(now) - wallMs(stepUpVerifiedAt) <= STEP_UP_TTL_MS
  );
}

export const STEP_UP_TTL_SECONDS = Math.round(STEP_UP_TTL_MS / 1000);

// ---------------------------------------------------------------------------
// Magic links — single use, WALL-clock expiry.
//
// A consumed or expired invite grants nothing, no matter how far the demo clock has been
// advanced, and no matter how many times the same URL is opened afterward.
// ---------------------------------------------------------------------------
export type MagicLinkPurpose = 'creator_offer' | 'buyer_handoff' | 'login';

export async function issueMagicLink(
  sql: Sql,
  userId: string,
  tenantId: string,
  purpose: MagicLinkPurpose,
): Promise<string> {
  const { token, hash } = newToken();
  const expiresAt = asWall(new Date(wallMs(systemWallClock.now()) + INVITE_TTL_MS).toISOString());
  await sql`
    insert into magic_link (tenant_id, user_id, token_hash, purpose, expires_at)
    values (${tenantId}, ${userId}, ${hash}, ${purpose}, ${expiresAt})
  `;
  return token;
}

export interface ConsumedMagicLink {
  userId: string;
  tenantId: string;
  role: Role;
}

/**
 * Consumes a magic link. Single-use is enforced with an atomic
 * `update ... where consumed_at is null`, so two simultaneous consumptions of the same link
 * cannot both succeed.
 */
export async function consumeMagicLink(
  sql: Sql,
  token: string,
  purpose: MagicLinkPurpose,
): Promise<ConsumedMagicLink | null> {
  const tokenHash = hashToken(token);
  const now = systemWallClock.now();
  try {
    const [row] = await sql<
      { id: string; user_id: string; tenant_id: string; role: Role; consumed_at: string | null; expires_at: string }[]
    >`
      select m.id, m.user_id, m.tenant_id, u.role, m.consumed_at, m.expires_at
        from magic_link m
        join app_user u on u.id = m.user_id
       where m.token_hash = ${tokenHash} and m.purpose = ${purpose}
    `;
    if (!row) return null;
    if (row.consumed_at !== null) return null;
    if (wallMs(asWall(row.expires_at)) <= wallMs(now)) return null;

    const consumed = await sql<{ id: string }[]>`
      update magic_link set consumed_at = ${now}
       where id = ${row.id} and consumed_at is null
      returning id
    `;
    if (consumed.length === 0) return null; // lost a race with another consumer

    return { userId: row.user_id, tenantId: row.tenant_id, role: row.role };
  } catch {
    return null;
  }
}

/**
 * Atomically checks AND consumes a step-up challenge for exactly one (session, handoff) pair.
 *
 * This is a single `UPDATE ... WHERE ... RETURNING` — the check and the single-use consumption are
 * the same statement, so there is no window between "is this fresh?" and "clear it" for a second
 * concurrent reveal request to slip through. Call this with a transaction-scoped `sql` (from
 * `sql.begin()`) so it participates in the same transaction that fetches the credential — per the
 * adversarial review, a step-up that is merely *read* and cleared afterward in a second statement
 * leaves a race window; consuming it as the gate itself removes that window.
 *
 * Returns `true` only if a fresh, unconsumed challenge scoped to `handoffId` existed and was just
 * cleared. Uses the WALL clock domain — sessions never move with the demo clock.
 */
export async function consumeStepUp(
  sql: Sql,
  input: { sessionId: string; handoffId: string },
  now: WallInstant = systemWallClock.now(),
): Promise<boolean> {
  const cutoff = new Date(wallMs(now) - STEP_UP_TTL_MS).toISOString();
  const rows = await sql<{ id: string }[]>`
    update session
       set step_up_at = null, step_up_handoff_id = null
     where id = ${input.sessionId}
       and step_up_handoff_id = ${input.handoffId}
       and step_up_at is not null
       and step_up_at >= ${cutoff}
    returning id
  `;
  return rows.length > 0;
}
