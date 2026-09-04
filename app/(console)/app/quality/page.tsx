import type { Metadata } from "next";
import { Callout } from "@/components/ui/Callout";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Stat } from "@/components/ui/Stat";
import { withDb } from "@/lib/console/db";
import { loadQueueQuality } from "@/lib/queries/console";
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


export const metadata: Metadata = { title: "Queue quality" };

export default async function QueueQualityPage() {
  const result = await withDb((sql) => loadQueueQuality(sql, DEMO_TENANT_ID));

  if (result.status === "not_connected") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="warning" title="Not connected">
          <code>DATABASE_URL</code> is not configured, so queue-quality metrics cannot be computed.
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

  const q = result.data;
  const healthy = q.incidents > 0 && q.findingsPerIncident >= 1.5;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Queue quality</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Is the queue teaching the operator to pay attention, or teaching them to ignore it?
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Findings per incident</CardTitle>
          <CardDescription>The headline metric on this page.</CardDescription>
        </CardHeader>
        <CardContent>
          <Stat
            label="Findings per incident"
            value={q.incidents === 0 ? "—" : q.findingsPerIncident.toFixed(2)}
            hint={
              q.incidents === 0
                ? "No incidents on file yet."
                : healthy
                  ? "Correlation is working: one root cause is explaining several symptoms."
                  : "Close to 1.0 — the queue may be degenerating into one alert per symptom instead of one incident per root cause."
            }
          />
          <p className="mt-4 max-w-2xl text-sm leading-6 text-fg-muted">
            A single expired licence can trip several detectors at once — delivery observed after
            expiry, missing stop proof, stale buyer evidence, duplicate consuming ads. A{" "}
            <strong className="text-fg">high</strong> findings-per-incident ratio means those
            collapsed into one row carrying several findings, which is correlation working as
            intended. A ratio <strong className="text-fg">near 1.0</strong> means every symptom is
            spawning its own incident — the exact failure mode this product was built to reject,
            because a queue of one-alert-per-symptom teaches the operator to stop reading it.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Volume</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <Stat label="Incidents on file" value={String(q.incidents)} />
            <Stat label="Total findings" value={String(q.findings)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Ownership &amp; recurrence</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <Stat
              label="Unowned incidents"
              value={String(q.unowned)}
              hint={q.unowned > 0 ? "Needs an assignment pass." : "Everything open has an owner."}
            />
            <Stat label="Reopened" value={String(q.reopened)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
          </CardHeader>
          <CardContent>
            <Stat
              label="Re-notifications sent"
              value={String(q.renotifications)}
              hint="Only fires on severity escalation, new scope, a missed deadline, or a reopen — anything else is duplicate noise."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>SEV-0 runbook</CardTitle>
          </CardHeader>
          <CardContent>
            <Stat
              label="SEV-0s past runbook deadline"
              value={String(q.sev0_past_deadline)}
              hint={
                q.sev0_past_deadline > 0
                  ? "These are actively over the pause-and-delete deadline right now."
                  : "None currently overdue."
              }
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
