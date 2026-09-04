import 'server-only';
import type { Sql } from 'postgres';
import { getSql } from '@/lib/db';

/**
 * Every console page routes data access through this. A missing `DATABASE_URL`, or a query that
 * throws, must render an honest "not connected" / "error" state rather than a 500 — the operator
 * console is not allowed to crash on an empty or misconfigured database.
 *
 * `status: 'ok'` with empty arrays is a DIFFERENT, legitimate state from `not_connected` — a
 * connected database with zero rows is the normal empty-state case pages must render calmly.
 */
export type DbResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'not_connected' }
  | { status: 'error'; message: string };

export async function withDb<T>(fn: (sql: Sql) => Promise<T>): Promise<DbResult<T>> {
  let sql: Sql;
  try {
    sql = getSql();
  } catch {
    return { status: 'not_connected' };
  }
  try {
    const data = await fn(sql);
    return { status: 'ok', data };
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}
