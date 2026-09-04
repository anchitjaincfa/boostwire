"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ListChecks,
  FileText,
  Search,
  ShieldCheck,
  FileSignature,
  KeyRound,
  ArrowRightLeft,
  RefreshCw,
  Users,
  Wallet,
  Workflow,
  ScrollText,
  Gauge,
} from "lucide-react";
import { cn } from "@/lib/cn";

const ITEMS = [
  { href: "/app", label: "Queue", icon: ListChecks },
  { href: "/app/briefs", label: "Briefs", icon: FileText },
  { href: "/app/sourcing", label: "Sourcing", icon: Search },
  { href: "/app/screening", label: "Screening", icon: ShieldCheck },
  { href: "/app/licences", label: "Licences", icon: FileSignature },
  { href: "/app/authorizations", label: "Authorizations", icon: KeyRound },
  { href: "/app/handoffs", label: "Handoffs", icon: ArrowRightLeft },
  { href: "/app/renewals", label: "Renewals", icon: RefreshCw },
  { href: "/app/creators", label: "Creators", icon: Users },
  { href: "/app/payouts", label: "Payouts", icon: Wallet },
  { href: "/app/automations", label: "Automations", icon: Workflow },
  { href: "/app/audit", label: "Audit", icon: ScrollText },
  { href: "/app/quality", label: "Queue quality", icon: Gauge },
] as const;

/**
 * The console shell's primary nav. Only Queue, incident detail, coverage and Queue quality are
 * implemented in this workstream — the rest link out to routes other workstreams own. A link to a
 * not-yet-built route is expected here, not a bug.
 */
export function ConsoleNav({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  const pathname = usePathname();
  const horizontal = orientation === "horizontal";

  return (
    <nav
      aria-label="Console"
      className={cn(horizontal ? "flex gap-1 overflow-x-auto p-2" : "flex flex-col gap-0.5 p-3")}
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = href === "/app" ? pathname === "/app" : pathname?.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 whitespace-nowrap rounded-control px-3 py-2 text-sm font-medium transition-colors",
              active ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-bg-sunken hover:text-fg",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
