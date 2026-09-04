import { cn } from "@/lib/cn";

export function Prose({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("prose-content max-w-none", className)} {...props} />;
}
