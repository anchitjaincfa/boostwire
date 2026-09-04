import type { Metadata } from "next";
import { Callout } from "@/components/ui/Callout";
import { LaneSection } from "@/components/console/LaneSection";
import { withDb } from "@/lib/console/db";
import { loadTenantClock } from "@/lib/console/clock";
import { loadLanes } from "@/lib/queries/console";
import { DEMO_TENANT_ID } from "@/lib/contract/tenant";

export const metadata: Metadata = { title: "Rights control queue" };

/**
 * The Rights Control Queue — home. Five lanes, in the order LANE_META defines them. Lane is a
 * server-computed projection from `loadLanes()`; this page renders the buckets it is handed and
 * never re-derives a lane from severity or state on its own.
 */
export default async function QueuePage() {
  const result = await withDb(async (sql) => {
    const clock = await loadTenantClock(sql, DEMO_TENANT_ID);
    const nowIso = clock?.nowIso ?? new Date().toISOString();
    const lanes = await loadLanes(sql, DEMO_TENANT_ID, nowIso);
    return { lanes, nowIso };
  });

  if (result.status === "not_connected") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="warning" title="Not connected">
          <code>DATABASE_URL</code> is not configured, so the rights control queue cannot be
          loaded. This is an honest empty state, not a bug in the queue logic — set the
          environment variable and reload.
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

  const { lanes, nowIso } = result.data;
  const totalOpen = lanes.reduce((n, l) => n + l.incidents.length, 0);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Rights control queue</h1>
        <p className="mt-1 text-sm text-fg-muted">
          {totalOpen === 0
            ? "Nothing open right now. One row per incident, never per finding — this queue never explodes a single root cause into a wall of alerts."
            : `${totalOpen} open incident${totalOpen === 1 ? "" : "s"}, grouped by root cause and lane — never one row per finding.`}
        </p>
      </div>

      {lanes.map((lane) => (
        <LaneSection
          key={lane.lane}
          lane={lane.lane}
          title={lane.title}
          blurb={lane.blurb}
          incidents={lane.incidents}
          nowIso={nowIso}
        />
      ))}
    </div>
  );
}
