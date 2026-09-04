import { AlertOctagon, ShieldAlert, Clock4, Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Severity } from "@/lib/contract/incident";

interface SeverityMeta {
  label: string;
  icon: LucideIcon;
  classes: string;
}

/**
 * SEV-0 uses a SOLID fill (bg-danger + text-bg — the page background colour, which is
 * near-white in light mode and near-black in dark mode, so it always contrasts against the
 * danger fill without a bespoke "on-danger" token). Every other severity uses the softer
 * tone-on-tint treatment, so SEV-0 reads as materially louder at a glance, not just redder.
 */
const META: Record<Severity, SeverityMeta> = {
  SEV_0: { label: "SEV-0 · Stop", icon: AlertOctagon, classes: "bg-danger text-bg border-danger" },
  SEV_1: { label: "SEV-1 · Block", icon: ShieldAlert, classes: "bg-danger-soft text-danger border-danger/40" },
  SEV_2: { label: "SEV-2 · Deadline", icon: Clock4, classes: "bg-warning-soft text-warning border-warning/40" },
  SEV_3: { label: "SEV-3 · Advisory", icon: Info, classes: "bg-bg-sunken text-fg-muted border-border" },
};

export function SeverityChip({ severity, className }: { severity: Severity; className?: string }) {
  const meta = META[severity];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
        meta.classes,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
