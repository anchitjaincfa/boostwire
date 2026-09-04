/**
 * TWO CLOCKS, deliberately not interchangeable.
 *
 * SEAM GUARD (Codex round 4, W0<->W6 and W3<->W6):
 *   "Security expiration and simulation time need different clocks: invite/session expiry must use
 *    wall time; license/evidence/flight evaluation uses demo time."
 *
 * Advancing the demo clock must NEVER expire a login session, a reveal challenge, or a signed
 * invite — otherwise the time-travel simulator becomes a way to bypass or break authentication.
 *
 * The two are structurally incompatible types, so passing one where the other is expected is a
 * compile error rather than a subtle production bug.
 */

/** Real wall-clock time. Governs sessions, invites, step-up challenges, rate limits. */
export type WallInstant = string & { readonly __brand: 'WallInstant' };

/** Virtual demo time. Governs licences, evidence freshness, flights, incident evaluation. */
export type DemoInstant = string & { readonly __brand: 'DemoInstant' };

export interface WallClock {
  readonly kind: 'wall';
  now(): WallInstant;
}

export interface DemoClock {
  readonly kind: 'demo';
  now(): DemoInstant;
}

export const systemWallClock: WallClock = {
  kind: 'wall',
  now: () => new Date().toISOString() as WallInstant,
};

/**
 * The demo clock is an OFFSET from wall time, persisted per tenant, so the simulator can advance
 * time without freezing it (relative ordering of new events still works).
 */
export function makeDemoClock(offsetMs: number): DemoClock {
  return {
    kind: 'demo',
    now: () => new Date(Date.now() + offsetMs).toISOString() as DemoInstant,
  };
}

/** Explicit, auditable conversions — never implicit. */
export const asWall = (iso: string): WallInstant => iso as WallInstant;
export const asDemo = (iso: string): DemoInstant => iso as DemoInstant;

export const wallMs = (t: WallInstant): number => Date.parse(t);
export const demoMs = (t: DemoInstant): number => Date.parse(t);
