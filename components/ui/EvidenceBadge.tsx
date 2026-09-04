import {
  HelpCircle,
  UserCheck,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Clock4,
  type LucideIcon,
} from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/cn";

/**
 * SEAM GUARD: this type is NOT declared here. It is the contract's `PresentationLabel`, re-exported
 * so there is exactly one list of grade values in the codebase. If the contract adds a grade, the
 * `Record<EvidenceGrade, ...>` maps below stop compiling — which is the point.
 *
 * Note the contract deliberately does not PERSIST a grade: grades are derived at render time from
 * atomic attestations, because a single enum conflates who attested, whether they agree, and how
 * fresh each report is.
 */
export type { PresentationLabel as EvidenceGrade } from "@/lib/contract/attestation";
import type { PresentationLabel as EvidenceGrade } from "@/lib/contract/attestation";

export interface EvidenceBadgeProps {
  /** What Boostwire actually knows about this fact right now. */
  grade: EvidenceGrade;
  /** Who attested to it — e.g. "creator", "buyer", "creator + buyer". */
  observer?: string;
  /** When that attestation was last collected. */
  observedAt?: string | Date;
  size?: "sm" | "md";
  className?: string;
}

interface GradeMeta {
  label: string;
  icon: LucideIcon;
  bg: string;
  fg: string;
  border: string;
}

const GRADE_META: Record<EvidenceGrade, GradeMeta> = {
  unknown: {
    label: "Unknown",
    icon: HelpCircle,
    bg: "var(--evidence-unknown-bg)",
    fg: "var(--evidence-unknown-fg)",
    border: "var(--evidence-unknown-border)",
  },
  creator_declared: {
    label: "Creator-declared",
    icon: UserCheck,
    bg: "var(--evidence-creator-bg)",
    fg: "var(--evidence-creator-fg)",
    border: "var(--evidence-creator-border)",
  },
  buyer_observed: {
    label: "Buyer-observed",
    icon: Eye,
    bg: "var(--evidence-buyer-bg)",
    fg: "var(--evidence-buyer-fg)",
    border: "var(--evidence-buyer-border)",
  },
  corroborated: {
    label: "Corroborated",
    icon: CheckCircle2,
    bg: "var(--evidence-corroborated-bg)",
    fg: "var(--evidence-corroborated-fg)",
    border: "var(--evidence-corroborated-border)",
  },
  conflicting: {
    label: "Conflicting",
    icon: AlertTriangle,
    bg: "var(--evidence-conflicting-bg)",
    fg: "var(--evidence-conflicting-fg)",
    border: "var(--evidence-conflicting-border)",
  },
  stale: {
    label: "Stale",
    icon: Clock4,
    bg: "var(--evidence-stale-bg)",
    fg: "var(--evidence-stale-fg)",
    border: "var(--evidence-stale-border)",
  },
};

/**
 * The signature Boostwire primitive. Every external fact in the product
 * renders through this component: grade, who said so, and as of when.
 * There is no code path that prints a bare "Verified" — the grade label
 * always ships with its provenance clause attached, and an absent
 * observation reads as exactly that, not as silence.
 */
export function EvidenceBadge({ grade, observer, observedAt, size = "md", className }: EvidenceBadgeProps) {
  const meta = GRADE_META[grade];
  const Icon = meta.icon;

  const dateLabel = observedAt ? `as of ${format(new Date(observedAt), "MMM d, yyyy")}` : "no observation on file";
  const segments = [meta.label, observer, dateLabel].filter(Boolean) as string[];

  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border font-medium",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
        className,
      )}
      style={{ backgroundColor: meta.bg, color: meta.fg, borderColor: meta.border }}
    >
      <Icon className={size === "sm" ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} aria-hidden="true" />
      <span className="font-mono tracking-tight">{segments.join(" · ")}</span>
    </span>
  );
}

export const EVIDENCE_GRADE_COPY: Record<EvidenceGrade, string> = {
  unknown: "Boostwire has not collected an attestation for this fact yet.",
  creator_declared: "The creator told us. The buyer has not confirmed it.",
  buyer_observed: "The buyer told us. The creator has not confirmed it.",
  corroborated: "Creator and buyer both attest to this, and both attestations are still inside their freshness window. The only grade Boostwire renders in green.",
  conflicting: "Creator and buyer both attested, and they disagree. This is the state most worth your attention, not the one to hide.",
  stale: "This was corroborated once. The evidence has aged past its refresh window and needs a new look before you rely on it.",
};
