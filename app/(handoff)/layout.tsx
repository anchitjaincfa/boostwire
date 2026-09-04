import { Nav } from "@/components/ui/Nav";
import { Footer } from "@/components/ui/Footer";

/**
 * Shell for the authenticated, destination-bound buyer handoff. Every response this route group
 * can produce that might carry a credential sets `CREDENTIAL_ROUTE_HEADERS` itself (see
 * `app/(handoff)/h/[id]/reveal/route.ts`); this layout adds no caching behaviour of its own.
 */
export default function HandoffLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-fg"
      >
        Skip to content
      </a>
      <Nav />
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <Footer />
    </div>
  );
}
