import { CheckCircle2 } from "lucide-react";

/** A real, explicit empty state — never a spinner, never an absent section. */
export function EmptyLane({ laneTitle }: { laneTitle: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-card border border-dashed border-border bg-bg-sunken px-5 py-6 text-sm text-fg-muted"
    >
      <CheckCircle2 className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
      <span>Nothing in {laneTitle} right now.</span>
    </div>
  );
}
