import type { ExposurePredicate } from "@/lib/contract/incident";
import { EXPOSURE_LABEL } from "@/lib/console/format";
import { cn } from "@/lib/cn";

export function ExposureList({
  predicates,
  className,
}: {
  predicates: readonly string[];
  className?: string;
}) {
  if (predicates.length === 0) {
    return <p className={cn("text-xs text-fg-subtle", className)}>No live exposure predicates recorded.</p>;
  }
  return (
    <ul className={cn("space-y-1", className)}>
      {predicates.map((p) => (
        <li key={p} className="flex items-start gap-1.5 text-xs text-fg-muted">
          <span aria-hidden="true" className="mt-1 h-1 w-1 shrink-0 rounded-full bg-danger" />
          <span>{EXPOSURE_LABEL[p as ExposurePredicate] ?? p}</span>
        </li>
      ))}
    </ul>
  );
}
