import { cn } from "@/lib/cn";

interface StatProps {
  label: string;
  value: string;
  hint?: string;
  className?: string;
}

export function Stat({ label, value, hint, className }: StatProps) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <span className="font-mono text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{value}</span>
      <span className="text-sm font-medium text-fg">{label}</span>
      {hint ? <span className="text-xs leading-5 text-fg-subtle">{hint}</span> : null}
    </div>
  );
}
