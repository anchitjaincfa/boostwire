/**
 * Data loading for the public shortlist (`app/(public)/s/[token]`).
 *
 * This is the one surface in Boostwire that is PUBLIC and requires NO LOGIN — which is exactly why
 * it must be physically incapable of returning a credential. The column list comes from
 * `shortlistProjection()` in `lib/queries/serializers.ts`, which does not contain the credential
 * column and asserts as much at both call time and in a repo-wide test. Everything else in this
 * file only ever ADDS commercial/engagement columns that are already safe by inspection — never a
 * `select *`.
 */
import 'server-only';
import type { Sql } from 'postgres';
import { hashToken } from '@/lib/auth';
import { shortlistProjection, assertNoSecrets } from '@/lib/queries/serializers';
import { systemWallClock, wallMs, asWall } from '@/lib/contract/clock';

export interface ShortlistPost {
  assetId: string;
  platform: 'tiktok' | 'instagram' | 'youtube';
  platformUrl: string;
  caption: string;
  postedAt: string;
  durationS: number | null;
  creatorHandle: string;
  creatorName: string;
  followers: number;
  /** Proposed licence window, if terms have been drafted yet. Written form — do not re-derive dates here. */
  windowStart: string | null;
  windowEnd: string | null;
  endInclusive: boolean | null;
  controllingTimezone: string | null;
  /** Drafted licence price, if a license_term_version already exists for this post + destination. */
  licenseTermPriceUsd: number | null;
  creatorAskUsd: number | null;
  brandPriceUsd: number | null;
  durationDays: number | null;
  priorityPoints: number;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  metricObservedAt: string | null;
}

export interface ShortlistView {
  id: string;
  tenantId: string;
  title: string;
  note: string | null;
  brandName: string;
  briefName: string;
  createdAt: string;
  expiresAt: string | null;
  isExpired: boolean;
  posts: ShortlistPost[];
}

/**
 * Extra, deliberately safe columns layered on top of `shortlistProjection()`. Run through the same
 * `assertNoSecrets` guard the contract uses, so a future edit here trips the same alarm.
 */
const EXTRA_COLUMNS = [
  'o.creator_ask_usd',
  'o.brand_price_usd',
  'o.duration_days',
  'sp.priority_points',
] as const;

export async function loadShortlistByToken(sql: Sql, token: string): Promise<ShortlistView | null> {
  assertNoSecrets(EXTRA_COLUMNS, 'shortlist');
  const tokenHash = hashToken(token);

  const [meta] = await sql<
    {
      id: string;
      tenant_id: string;
      title: string;
      note: string | null;
      brand_name: string;
      brief_name: string;
      created_at: string;
      expires_at: string | null;
    }[]
  >`
    select s.id, s.tenant_id, s.title, s.note, b.name as brand_name,
           br.name as brief_name, s.created_at, s.expires_at
      from shortlist s
      join brief br on br.id = s.brief_id
      join brand b on b.id = br.brand_id
     where s.token_hash = ${tokenHash}
  `;
  if (!meta) return null;

  const isExpired =
    meta.expires_at !== null && wallMs(asWall(meta.expires_at)) <= wallMs(systemWallClock.now());

  const view: ShortlistView = {
    id: meta.id,
    tenantId: meta.tenant_id,
    title: meta.title,
    note: meta.note,
    brandName: meta.brand_name,
    briefName: meta.brief_name,
    createdAt: meta.created_at,
    expiresAt: meta.expires_at,
    isExpired,
    posts: [],
  };

  // An expired shortlist is still a "found" resource (so the page can explain WHY it is gone)
  // but never renders posts — proposals do not outlive their stated expiry.
  if (isExpired) return view;

  const projection = shortlistProjection();
  const rows = await sql<Record<string, unknown>[]>`
    select ${sql.unsafe(projection)},
           o.creator_ask_usd, o.brand_price_usd, o.duration_days, sp.priority_points,
           pm.views, pm.likes, pm.comments, pm.shares, pm.saves, pm.observed_at as metric_observed_at
      from shortlist_item si
      join sourced_post sp on sp.id = si.sourced_post_id
      join licensed_asset la on la.id = sp.licensed_asset_id
      join creator c on c.id = la.creator_id
      join brief bx on bx.id = sp.brief_id
      left join license_term lt on lt.licensed_asset_id = la.id and lt.destination_id = bx.destination_id
      left join lateral (
        select * from license_term_version v
         where v.license_term_id = lt.id
         order by v.version_no desc
         limit 1
      ) ltv on lt.id is not null
      left join offer o on o.sourced_post_id = sp.id
      left join lateral (
        select * from post_metric_snapshot m
         where m.licensed_asset_id = la.id
         order by m.observed_at desc
         limit 1
      ) pm on true
     where si.shortlist_id = ${meta.id}
     order by si.position asc
  `;

  view.posts = rows.map(mapPostRow);
  return view;
}

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function mapPostRow(r: Record<string, unknown>): ShortlistPost {
  return {
    assetId: String(r.asset_id),
    platform: r.platform as ShortlistPost['platform'],
    platformUrl: String(r.platform_url),
    caption: String(r.caption ?? ''),
    postedAt: r.posted_at instanceof Date ? r.posted_at.toISOString() : String(r.posted_at),
    durationS: num(r.duration_s),
    creatorHandle: String(r.creator_handle),
    creatorName: String(r.creator_name),
    followers: num(r.followers) ?? 0,
    windowStart: (r.window_start as string | null) ?? null,
    windowEnd: (r.window_end as string | null) ?? null,
    endInclusive: (r.end_inclusive as boolean | null) ?? null,
    controllingTimezone: (r.controlling_timezone as string | null) ?? null,
    licenseTermPriceUsd: num(r.price_usd),
    creatorAskUsd: num(r.creator_ask_usd),
    brandPriceUsd: num(r.brand_price_usd),
    durationDays: num(r.duration_days),
    priorityPoints: num(r.priority_points) ?? 0,
    views: num(r.views),
    likes: num(r.likes),
    comments: num(r.comments),
    shares: num(r.shares),
    saves: num(r.saves),
    metricObservedAt:
      r.metric_observed_at instanceof Date ? r.metric_observed_at.toISOString() : (r.metric_observed_at as string | null),
  };
}

export type ShortlistEventKind = 'opened' | 'card_expanded' | 'bundle_started';

/**
 * Opens and card expansions ONLY. Deliberately not dwell time — see `db/migrations/0002_workflow.sql`:
 * prefetch, link scanners and idle tabs pollute a dwell signal, and it must never be presented as
 * buyer intent. Best-effort: a failed write never breaks the page.
 */
export async function logShortlistEvent(
  sql: Sql,
  shortlistId: string,
  kind: ShortlistEventKind,
  itemId: string | null = null,
): Promise<void> {
  try {
    await sql`
      insert into shortlist_view_event (shortlist_id, kind, item_id)
      values (${shortlistId}, ${kind}, ${itemId})
    `;
  } catch {
    // Telemetry must never fail the request it is describing.
  }
}
