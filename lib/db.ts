/**
 * Database access.
 *
 * SEAM GUARD — jsonb double-encoding. This one has bitten this codebase's author before and Codex
 * predicted it again for W0<->W2:
 *
 *   "`normalizedValue` and compiled constraints are prime double-encoding targets: W2 calls
 *    JSON.stringify(), then postgres.js serializes that string into jsonb. W1/W4 receive a JSON
 *    string instead of an object."
 *
 * postgres.js re-encodes a STRING bound to a `::jsonb` placeholder, producing a jsonb *string*
 * rather than a jsonb *object*. `{"a":1}` becomes `"{\"a\":1}"`. It type-checks, it round-trips,
 * and every reader silently gets a string.
 *
 * The fix, used everywhere in this codebase: pass the object through `jsonbParam()`, which
 * stringifies EXACTLY once and casts `::text::jsonb`. Never `JSON.stringify` into a `::jsonb`
 * placeholder, and never bind a raw object to one.
 */
import postgres from 'postgres';

declare global {
  // eslint-disable-next-line no-var
  var __boostwireSql: ReturnType<typeof postgres> | undefined;
}

function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  return url;
}

export function getSql() {
  if (!globalThis.__boostwireSql) {
    globalThis.__boostwireSql = postgres(connectionString(), {
      // Supabase transaction pooler (port 6543) does not support prepared statements.
      prepare: false,
      max: 4,
      idle_timeout: 20,
      connect_timeout: 15,
      transform: { undefined: null },
      types: {
        // Return bigint as string so 19-digit platform ids never touch a JS number.
        bigint: postgres.BigInt,
      },
    });
  }
  return globalThis.__boostwireSql;
}

/**
 * The ONLY sanctioned way to bind a JSON value.
 *
 *   await sql`insert into attestation (normalized_value) values (${jsonbParam(v)}::text::jsonb)`
 *
 * The `::text::jsonb` cast is what prevents the double encoding: the driver sends a plain text
 * parameter, and Postgres — not the driver — performs the JSON parse.
 */
export function jsonbParam(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * Reads a jsonb column back, tolerating a legacy double-encoded value rather than silently
 * handing a string to a caller that expects an object. Throws loudly on the second unwrap so the
 * bug is found in tests instead of in the UI.
 */
export function readJsonb<T = unknown>(value: unknown, context: string): T {
  if (typeof value !== 'string') return value as T;
  try {
    const once = JSON.parse(value);
    if (typeof once === 'string') {
      throw new Error(
        `double-encoded jsonb detected at ${context}: use jsonbParam(v) with ::text::jsonb on write`,
      );
    }
    return once as T;
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('double-encoded')) throw e;
    throw new Error(`malformed jsonb at ${context}`);
  }
}
