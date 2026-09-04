import { Clock } from "lucide-react";
import { cn } from "@/lib/cn";

export function ClockBanner({
  nowIso,
  connected,
  className,
}: {
  nowIso: string | null;
  connected: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 rounded-control border border-border bg-bg-sunken px-3 py-1.5 text-xs font-mono text-fg-muted",
        className,
      )}
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
      {connected && nowIso ? (
        <span>
          Demo clock <span className="text-fg">{nowIso.slice(0, 16).replace("T", " ")} UTC</span>
        </span>
      ) : (
        <span className="text-warning">Demo clock unavailable — not connected</span>
      )}
    </div>
  );
}
