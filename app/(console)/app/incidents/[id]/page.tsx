import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { format } from "date-fns";
import { ShieldOff, ArrowRight } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { Badge } from "@/components/ui/Badge";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { SeverityChip } from "@/components/console/SeverityChip";
import { SafeThrough } from "@/components/console/SafeThrough";
import { ExposureList } from "@/components/console/ExposureList";
import { withDb } from "@/lib/console/db";
import { loadTenantClock } from "@/lib/console/clock";
import { loadIncidentDetail } from "@/lib/console/incident-data";
import { reencodeAdKeyString } from "@/lib/console/adkey";
import { ROOT_CAUSE_LABEL } from "@/lib/console/format";
import { canSuppress, SEVERITY_META } from "@/lib/contract/incident";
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


export const metadata: Metadata = { title: "Incident" };

const IdParam = z.string().uuid();

export default async function IncidentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsedId = IdParam.safeParse(id);
  if (!parsedId.success) notFound();

  const result = await withDb(async (sql) => {
    const clock = await loadTenantClock(sql, DEMO_TENANT_ID);
    const nowIso = clock?.nowIso ?? new Date().toISOString();
    const detail = await loadIncidentDetail(sql, DEMO_TENANT_ID, parsedId.data);
    return { detail, nowIso };
  });

  if (result.status === "not_connected") {
    return (
      <div className="mx-auto max-w-2xl">
        <Callout tone="warning" title="Not connected">
          <code>DATABASE_URL</code> is not configured, so this incident cannot be loaded.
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
  if (!result.data.detail) notFound();

  const { detail, nowIso } = result.data;
  const { incident, findings, events, affectedAdKeys } = detail;
  const suppressible = canSuppress(incident);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <SeverityChip severity={incident.severity} />
          <Badge tone="outline">{incident.state.replace(/_/g, " ")}</Badge>
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg">{incident.title}</h1>
        <p className="mt-1 text-sm text-fg-muted">{ROOT_CAUSE_LABEL[incident.rootCauseCode]}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Boundary</CardTitle>
            <CardDescription>Last instant this use is provably covered.</CardDescription>
          </CardHeader>
          <CardContent>
            <SafeThrough safeThrough={incident.safeThrough} nowIso={nowIso} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Owner</CardTitle>
          </CardHeader>
          <CardContent>
            {incident.ownerName ? (
              <p className="text-sm text-fg">{incident.ownerName}</p>
            ) : (
              <p className="text-sm font-semibold text-danger">Unowned</p>
            )}
          </CardContent>
        </Card>
      </div>

      {incident.exposurePredicates.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Exposure</CardTitle>
            <CardDescription>Why this reached {SEVERITY_META[incident.severity].label}.</CardDescription>
          </CardHeader>
          <CardContent>
            <ExposureList predicates={incident.exposurePredicates} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldOff className="h-4 w-4 text-fg-subtle" aria-hidden="true" />
            Suppression
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!suppressible ? (
            <p className="text-sm text-fg-muted">
              SEV-0 incidents can never be suppressed. That is a hard rule, not a setting anyone
              can override here.
            </p>
          ) : incident.suppressedUntil ? (
            <p className="text-sm text-fg-muted">
              Suppressed until {format(new Date(incident.suppressedUntil), "MMM d, yyyy HH:mm")}{" "}
              UTC.{incident.suppressionReason ? ` Reason: ${incident.suppressionReason}` : ""}
            </p>
          ) : (
            <p className="text-sm text-fg-muted">Not suppressed.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Findings ({findings.length})</CardTitle>
          <CardDescription>One incident, many findings — this is correlation working, not noise.</CardDescription>
        </CardHeader>
        <CardContent>
          {findings.length === 0 ? (
            <p className="text-sm text-fg-subtle">No findings recorded on this incident yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {findings.map((f) => (
                <li key={f.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-fg-subtle">{f.detectorId}</span>
                    {f.edgeState && (
                      <Badge tone={f.edgeState === "broken" ? "danger" : f.edgeState === "unproven" ? "warning" : "success"}>
                        {f.edgeState}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-fg">{f.summary}</p>
                  <p className="mt-1 font-mono text-xs text-fg-subtle">
                    observed {format(new Date(f.observedAt), "MMM d, yyyy HH:mm")} UTC
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Event timeline</CardTitle>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-sm text-fg-subtle">No events recorded yet.</p>
          ) : (
            <ol className="space-y-3">
              {events.map((e) => (
                <li key={e.id} className="flex gap-3 text-sm">
                  <time dateTime={e.at} className="w-36 shrink-0 font-mono text-xs text-fg-subtle">
                    {format(new Date(e.at), "MMM d HH:mm")}
                  </time>
                  <div className="min-w-0">
                    <p className="text-fg">
                      <span className="font-medium">{e.kind.replace(/_/g, " ")}</span> — {e.actor}
                    </p>
                    {e.note && <p className="text-fg-muted">{e.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Affected ads</CardTitle>
          <CardDescription>Open the coverage graph for each ad this incident touches.</CardDescription>
        </CardHeader>
        <CardContent>
          {affectedAdKeys.length === 0 ? (
            <p className="text-sm text-fg-subtle">No ad-level findings recorded on this incident.</p>
          ) : (
            <ul className="space-y-2">
              {affectedAdKeys.map((key) => (
                <li key={key}>
                  <Link
                    href={`/app/coverage/${reencodeAdKeyString(key)}`}
                    className="inline-flex items-center gap-1.5 font-mono text-sm font-medium text-accent hover:underline"
                  >
                    {key}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
