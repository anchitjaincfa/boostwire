import { Info, TriangleAlert, ShieldAlert, CircleCheck } from "lucide-react";
import { cn } from "@/lib/cn";

type CalloutTone = "neutral" | "info" | "warning" | "danger" | "success";

interface CalloutProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: CalloutTone;
  title?: string;
}

const toneStyles: Record<CalloutTone, { wrap: string; icon: React.ElementType }> = {
  neutral: { wrap: "bg-bg-sunken border-border text-fg-muted", icon: Info },
  info: { wrap: "bg-accent-soft border-accent/30 text-fg", icon: Info },
  warning: { wrap: "bg-warning-soft border-warning/40 text-fg", icon: TriangleAlert },
  danger: { wrap: "bg-danger-soft border-danger/40 text-fg", icon: ShieldAlert },
  success: { wrap: "bg-success-soft border-success/40 text-fg", icon: CircleCheck },
};

export function Callout({ tone = "neutral", title, className, children, ...props }: CalloutProps) {
  const { wrap, icon: Icon } = toneStyles[tone];
  return (
    <div
      className={cn("flex gap-3 rounded-card border p-4 sm:p-5", wrap, className)}
      {...props}
    >
      <Icon className="mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-sm leading-6">
        {title ? <p className="mb-1 font-semibold text-fg">{title}</p> : null}
        <div className="text-fg-muted [&_strong]:text-fg [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2">
          {children}
        </div>
      </div>
    </div>
  );
}
