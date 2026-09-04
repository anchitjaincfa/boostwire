/**
 * Interval normalization — ONE place, because there are two ways to get this wrong and both
 * were predicted.
 *
 * SEAM GUARD (Codex round 4, W0<->W1):
 *   "W0 defines `ends` plus `inclusive`; W1 will likely normalize to an exclusive end. A second
 *    conversion in W2 or W1 creates a one-day or one-millisecond boundary error."
 *
 * SEAM GUARD (Codex round 4, W1<->W2):
 *   "W2 may preserve local-date ends such as 2026-11-01; W1 may parse them as UTC rather than in
 *    controlling_timezone."
 *
 * Therefore: an inclusive END DATE is resolved to an exclusive UTC instant exactly once, here,
 * using the controlling timezone of the agreement. Nothing downstream re-normalizes.
 */

/** A rights window, as it is written in an agreement. */
export interface WrittenWindow {
  /** Either an instant, or a bare calendar date to be resolved in `timezone`. */
  readonly start: string;
  readonly end: string;
  /** If true, the whole of the end DAY is included — the classic off-by-one-day source. */
  readonly endInclusive: boolean;
  /** IANA zone that legally controls the boundary, e.g. 'America/Los_Angeles'. */
  readonly timezone: string;
}

/** A window normalized to half-open UTC instants: [startMs, endExclusiveMs). */
export interface ResolvedWindow {
  readonly startMs: number;
  readonly endExclusiveMs: number;
  readonly timezone: string;
  readonly endInclusive: boolean;
}

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Offset of `tz` from UTC, in ms, at the given instant. Handles DST correctly. */
export function tzOffsetMs(utcMs: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const { type, value } of dtf.formatToParts(new Date(utcMs))) p[type] = value;
  // `hour` can format as 24 for midnight under hour12:false.
  const hour = p.hour === '24' ? '00' : p.hour;
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - utcMs;
}

/** Resolve a wall-clock local time in `tz` to a UTC epoch ms. DST-safe (two-pass). */
export function localToUtcMs(local: string, tz: string): number {
  const naive = Date.parse(local.endsWith('Z') ? local.slice(0, -1) : local);
  if (Number.isNaN(naive)) throw new Error(`unparseable local time: ${local}`);
  let utc = naive - tzOffsetMs(naive, tz);
  // Second pass: the offset may itself differ at the corrected instant (DST boundary).
  utc = naive - tzOffsetMs(utc, tz);
  return utc;
}

const DAY_MS = 86_400_000;

/**
 * The single normalization point. Returns a half-open [start, endExclusive) window in UTC ms.
 *
 * A bare date with `endInclusive` becomes the START of the following day in the controlling
 * timezone — computed via calendar arithmetic, not `+ 24h`, so a DST transition day (23 or 25
 * hours long) resolves correctly.
 */
export function resolveWindow(w: WrittenWindow): ResolvedWindow {
  const startMs = BARE_DATE.test(w.start)
    ? localToUtcMs(`${w.start}T00:00:00`, w.timezone)
    : Date.parse(w.start);

  let endExclusiveMs: number;
  if (BARE_DATE.test(w.end)) {
    if (w.endInclusive) {
      const [y, m, d] = w.end.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1)); // calendar-correct next day
      const nextDate = next.toISOString().slice(0, 10);
      endExclusiveMs = localToUtcMs(`${nextDate}T00:00:00`, w.timezone);
    } else {
      endExclusiveMs = localToUtcMs(`${w.end}T00:00:00`, w.timezone);
    }
  } else {
    const parsed = Date.parse(w.end);
    // An inclusive instant end includes that exact millisecond.
    endExclusiveMs = w.endInclusive ? parsed + 1 : parsed;
  }

  if (Number.isNaN(startMs) || Number.isNaN(endExclusiveMs)) {
    throw new Error(`unparseable window: ${w.start} .. ${w.end}`);
  }
  return { startMs, endExclusiveMs, timezone: w.timezone, endInclusive: w.endInclusive };
}

/** Half-open containment. The ONLY way any engine asks "was this instant covered?". */
export function windowContains(win: ResolvedWindow, instantMs: number): boolean {
  return instantMs >= win.startMs && instantMs < win.endExclusiveMs;
}

/** Do two half-open windows overlap at all? */
export function windowsOverlap(a: ResolvedWindow, b: ResolvedWindow): boolean {
  return a.startMs < b.endExclusiveMs && b.startMs < a.endExclusiveMs;
}

export const dayMs = DAY_MS;
