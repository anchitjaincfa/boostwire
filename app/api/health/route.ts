/**
 * Health check. Reports DB reachability HONESTLY — never throws, never fakes an "ok" it did not
 * verify, and never leaks a connection string or stack trace into the response.
 */
import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const startedAt = Date.now();

  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { status: 'not_connected', reason: 'DATABASE_URL is not set', checkedAt: new Date().toISOString() },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const sql = getSql();
    await sql`select 1 as ok`;
    return NextResponse.json(
      { status: 'ok', latencyMs: Date.now() - startedAt, checkedAt: new Date().toISOString() },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        status: 'unreachable',
        reason: err instanceof Error ? err.message : 'unknown database error',
        checkedAt: new Date().toISOString(),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
