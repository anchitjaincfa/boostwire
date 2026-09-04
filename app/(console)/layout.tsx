import type { Metadata } from "next";
import Link from "next/link";
import { RadioTower } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { ConsoleNav } from "@/components/console/ConsoleNav";
import { ClockBanner } from "@/components/console/ClockBanner";
import { withDb } from "@/lib/console/db";
import { loadTenantClock } from "@/lib/console/clock";
import { DEMO_TENANT_ID } from "@/lib/contract/tenant";

/**
 * NEVER statically prerendered.
 *
 * Without this the console is rendered at BUILD time — against whatever the database held then,
 * which was nothing — and Vercel serves that snapshot forever (x-vercel-cache: HIT). A rights
 * console showing a cached instant is worse than one showing an error: the whole product exists to
 * say what is true RIGHT NOW, and a stale coverage verdict is exactly the failure it is meant to
 * catch in other systems.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;


/**
 * The operator console shell. A distinct route group from `(marketing)` — its own nav, its own
 * header, and a persistent honest banner: this is demo software, synthetic data, no live platform
 * integration. That banner is not a dismissible toast; it stays on every console page.
 */
export const metadata: Metadata = {
  title: { default: "Rights control queue — Boostwire console", template: "%s — Boostwire console" },
};

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const clockResult = await withDb((sql) => loadTenantClock(sql, DEMO_TENANT_ID));
  const nowIso = clockResult.status === "ok" && clockResult.data ? clockResult.data.nowIso : null;
  const connected = clockResult.status === "ok";

  return (
    <div className="flex min-h-screen bg-bg">
      <a
        href="#console-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-fg"
      >
        Skip to content
      </a>

      <aside className="hidden w-60 shrink-0 border-r border-border bg-bg-raised md:block">
        <div className="flex h-16 items-center gap-2 border-b border-border px-4">
          <RadioTower className="h-5 w-5 text-accent" aria-hidden="true" />
          <Link href="/app" className="text-[15px] font-semibold tracking-tight text-fg">
            Boostwire console
          </Link>
        </div>
        <ConsoleNav />
      </aside>

      <div className="flex min-h-screen flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2 md:hidden">
            <RadioTower className="h-5 w-5 text-accent" aria-hidden="true" />
            <span className="text-sm font-semibold text-fg">Boostwire</span>
          </div>
          <div className="flex-1" />
          <ClockBanner nowIso={nowIso} connected={connected} />
        </header>

        <div className="border-b border-border bg-bg-raised md:hidden">
          <ConsoleNav orientation="horizontal" />
        </div>

        <div className="px-4 pt-4 sm:px-6">
          <Callout tone="neutral" title="Demo environment — synthetic data only">
            No live platform integration. Nothing on this console reads or writes a real ad
            account, and no credential shown here is real.
          </Callout>
        </div>

        <main id="console-main" className="flex-1 px-4 py-6 sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
