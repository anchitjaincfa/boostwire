import { formatDistanceStrict } from "date-fns";
import { cn } from "@/lib/cn";

/**
 * Renders a safe-through boundary plus humanised time remaining — computed against the DEMO clock
 * (`nowIso`), never the real wall clock. `formatDistanceStrict(date, baseDate)` takes an explicit
 * base date for exactly this reason: `formatDistanceToNow()` always compares to `Date.now()`,
 * which would make the time-travel simulator look broken.
 */
export function SafeThrough({
  safeThrough,
  nowIso,
  className,
}: {
  safeThrough: string | null;
  nowIso: string;
  className?: string;
}) {
  if (!safeThrough) {
    return (
      <span className={cn("text-sm text-fg-subtle", className)}>No safe-through boundary on file.</span>
    );
  }

  const now = new Date(nowIso);
  const boundary = new Date(safeThrough);
  const passed = boundary.getTime() <= now.getTime();
  const relative = formatDistanceStrict(boundary, now, { addSuffix: true });

  return (
    <span className={cn("inline-flex flex-col items-start text-sm", className)}>
      <span className={cn("font-medium", passed ? "text-danger" : "text-fg")}>
        {passed ? `Boundary passed ${relative}` : `Safe through — ${relative}`}
      </span>
      <time dateTime={boundary.toISOString()} className="font-mono text-xs text-fg-subtle">
        {boundary.toISOString().slice(0, 16).replace("T", " ")} UTC
      </time>
    </span>
  );
}
