import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Callout } from "@/components/ui/Callout";
import { CoverageGraphView } from "@/components/console/CoverageGraphView";
import { withDb } from "@/lib/console/db";
import { loadTenantClock } from "@/lib/console/clock";
import { loadCoverageInputForAdKey } from "@/lib/console/coverage-data";
import { decodeAdKey } from "@/lib/console/adkey";
import { evaluateCoverage } from "@/lib/engine/coverage";
import { asDemo } from "@/lib/contract/clock";
import { DEMO_TENANT_ID } from "@/lib/contract/tenant";

/**
 * NEVER statically prerendered.
 *
 * Without this the console is rendered at BUILD time — against whatever the database held then,
 * which was nothing — and Vercel serves that snapshot forever (x-vercel-cache: HIT). A rights
 * console showing a cached instant is worse than one showing an error: the whole product exists to
 * say what is true RIGHT NOW, and a stale coverage verdict is exactly the failure it is meant to
 * catch in other systems.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;


export const metadata: Metadata = { title: "Coverage graph" };

/**
 * `.strict()` so an unknown query key is an ERROR, not silently ignored. Without this, a typo
 * like `?at=...` instead of `?asOf=...` would look like the time-travel simulator did nothing —
 * the exact seam this page is guarding against.
 */
const SearchParams = z.object({ asOf: z.string().datetime().optional() }).strict();

export default async function CoveragePage({
  params,
  searchParams,
}: {
  params: Promise<{ adKey: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { adKey } = await params;
  const identity = decodeAdKey(adKey);
  if (!identity) notFound();

  const rawSearchParams = await searchParams;
  const parsedParams = SearchParams.safeParse(rawSearchParams);

  if (!parsedParams.success) {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="danger" title="Unrecognized query parameter">
          <p>
            This page accepts exactly one query parameter, <code>asOf</code> (an ISO-8601 instant).
            The URL sent something this page does not recognize, so it is being rejected rather
            than silently ignored — otherwise the time-travel simulator could look like it did
            nothing at all.
          </p>
        </Callout>
      </div>
    );
  }

  const result = await withDb(async (sql) => {
    const clock = await loadTenantClock(sql, DEMO_TENANT_ID);
    const nowIso = clock?.nowIso ?? new Date().toISOString();
    const lookup = await loadCoverageInputForAdKey(sql, DEMO_TENANT_ID, identity);
    return { lookup, nowIso };
  });

  if (result.status === "not_connected") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="warning" title="Not connected">
          <code>DATABASE_URL</code> is not configured, so no coverage graph can be built.
        </Callout>
      </div>
    );
  }
  if (result.status === "error") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="danger" title="Query failed">
          {result.message}
        </Callout>
      </div>
    );
  }

  const { lookup, nowIso } = result.data;
  const asOfIso = parsedParams.data.asOf ?? nowIso;

  if (lookup.kind === "not_found") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="neutral" title="No such ad on file">
          Boostwire has no observed ad matching account {identity.adAccountId} / campaign{" "}
          {identity.campaignId} / ad group {identity.adGroupId} / ad {identity.adId}.
        </Callout>
      </div>
    );
  }

  if (lookup.kind === "no_lineage") {
    const ad = lookup.observedAd;
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="warning" title="No licensed asset to evaluate against">
          <p>
            The creative behind this ad has not been traced to any licensed asset, so Boostwire
            cannot construct a coverage claim to prove or disprove — there is no licence,
            authorization, or clause for the rest of the chain to attach to. That makes this{" "}
            <strong>unprovable</strong>, not a violation.
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs">
            <dt className="text-fg-subtle">Status</dt>
            <dd>{ad.status}</dd>
            <dt className="text-fg-subtle">First delivered</dt>
            <dd>{ad.firstDeliveredAt ?? "—"}</dd>
            <dt className="text-fg-subtle">Last delivered</dt>
            <dd>{ad.lastDeliveredAt ?? "—"}</dd>
            <dt className="text-fg-subtle">Spend</dt>
            <dd>${ad.spendUsd.toFixed(2)}</dd>
          </dl>
        </Callout>
      </div>
    );
  }

  const graph = evaluateCoverage(lookup.input, asDemo(asOfIso));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Coverage graph</h1>
        <p className="mt-1 text-sm text-fg-muted">
          {lookup.input.licensedAssetLabel} — the chain that must hold for this ad to be a lawful use.
        </p>
      </div>
      <CoverageGraphView graph={graph} clauseLabels={lookup.clauseLabels} asOfIso={asOfIso} />
    </div>
  );
}
