import { SEVERITY_META, type Lane } from "@/lib/contract/incident";
import { Callout } from "@/components/ui/Callout";
import { EmptyLane } from "./EmptyLane";
import { IncidentRow, type IncidentRowIncident } from "./IncidentRow";
import { cn } from "@/lib/cn";

/**
 * "Stop now" is the only lane that means delivery is happening without rights, and it has to
 * look materially different from the other four — not just a redder badge. It gets a solid
 * danger-tinted panel and the SEV-0 runbook surfaced inline, not one click away.
 */
export function LaneSection({
  lane,
  title,
  blurb,
  incidents,
  nowIso,
}: {
  lane: Lane;
  title: string;
  blurb: string;
  incidents: IncidentRowIncident[];
  nowIso: string;
}) {
  const critical = lane === "stop_now";

  return (
    <section
      aria-labelledby={`lane-${lane}`}
      className={cn(
        "rounded-card border p-5 sm:p-6",
        critical ? "border-danger bg-danger-soft/70 shadow-raised" : "border-border bg-bg-raised",
      )}
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 id={`lane-${lane}`} className={cn("text-lg font-semibold", critical ? "text-danger" : "text-fg")}>
          {title}
          <span className="ml-2 font-mono text-sm font-normal text-fg-subtle">({incidents.length})</span>
        </h2>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-fg-muted">{blurb}</p>

      {critical && incidents.length > 0 && (
        <Callout tone="danger" title="SEV-0 runbook" className="mt-4">
          {SEVERITY_META.SEV_0.action}
        </Callout>
      )}

      {incidents.length === 0 ? (
        <div className="mt-4">
          <EmptyLane laneTitle={title} />
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {incidents.map((incident) => (
            <IncidentRow key={incident.id} incident={incident} lane={lane} nowIso={nowIso} />
          ))}
        </ul>
      )}
    </section>
  );
}
