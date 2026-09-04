import Link from "next/link";
import { UserX } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SeverityChip } from "./SeverityChip";
import { SafeThrough } from "./SafeThrough";
import { ExposureList } from "./ExposureList";
import { ROOT_CAUSE_LABEL, primaryActionLabel } from "@/lib/console/format";
import type { Incident, Lane } from "@/lib/contract/incident";
import { cn } from "@/lib/cn";

export interface IncidentRowIncident extends Incident {
  findingCount: number;
  ownerName: string | null;
}

/**
 * One incident, many findings — this row never explodes into one line per finding. It shows:
 * severity, title, root cause, finding count, owner (or a loud "Unowned"), the safe-through
 * boundary with time remaining, exposure predicates, and exactly ONE primary next action.
 */
export function IncidentRow({
  incident,
  lane,
  nowIso,
}: {
  incident: IncidentRowIncident;
  lane: Lane;
  nowIso: string;
}) {
  const critical = lane === "stop_now";

  return (
    <li
      className={cn(
        "rounded-card border p-4 sm:p-5",
        critical ? "border-danger/50 bg-danger-soft" : "border-border bg-bg-raised",
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityChip severity={incident.severity} />
            {incident.state === "reopened" && <Badge tone="warning">Reopened</Badge>}
            {incident.state === "waiting_external" && <Badge tone="outline">Waiting externally</Badge>}
            {incident.suppressedUntil && incident.severity !== "SEV_0" && (
              <Badge tone="neutral">Suppressed</Badge>
            )}
          </div>

          <h3 className="mt-2 text-sm font-semibold text-fg">
            <Link href={`/app/incidents/${incident.id}`} className="hover:underline">
              {incident.title}
            </Link>
          </h3>
          <p className="mt-1 text-xs text-fg-muted">{ROOT_CAUSE_LABEL[incident.rootCauseCode]}</p>
          <p className="mt-1 font-mono text-xs text-fg-subtle">
            {incident.findingCount} finding{incident.findingCount === 1 ? "" : "s"}
          </p>

          <div className="mt-3">
            {incident.ownerName ? (
              <span className="text-xs text-fg-muted">Owner: {incident.ownerName}</span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger">
                <UserX className="h-3 w-3" aria-hidden="true" /> Unowned
              </span>
            )}
          </div>

          {incident.exposurePredicates.length > 0 && (
            <div className="mt-3 max-w-md">
              <ExposureList predicates={incident.exposurePredicates} />
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-start gap-3 sm:items-end">
          <SafeThrough safeThrough={incident.safeThrough} nowIso={nowIso} />
          <Button href={`/app/incidents/${incident.id}`} size="sm" variant={critical ? "primary" : "secondary"}>
            {primaryActionLabel(lane, incident.ownerName)}
          </Button>
        </div>
      </div>
    </li>
  );
}
