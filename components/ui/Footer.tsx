import Link from "next/link";
import { RadioTower, FlaskConical } from "lucide-react";
import { Container } from "./Container";

const PRODUCT_LINKS = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/for-brands", label: "For brands" },
  { href: "/for-creators", label: "For creators" },
  { href: "/pricing", label: "Pricing" },
  { href: "/faq", label: "FAQ" },
];

const LEGAL_LINKS = [
  { href: "/legal/terms", label: "Terms of service" },
  { href: "/legal/privacy", label: "Privacy policy" },
  { href: "/legal/creator-license", label: "Creator licence specimen" },
];

export function Footer() {
  return (
    <footer className="border-t border-border bg-bg-raised">
      <Container className="py-4">
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-card border border-warning/40 bg-warning-soft px-4 py-3 text-xs leading-5 text-fg"
        >
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p>
            <strong className="font-semibold">Demo data.</strong> Every brand, creator handle, post, price, and
            screen on this site is synthetic and for illustration only. No figure here is a real quote, and no
            name here refers to a real company or person.
          </p>
        </div>
      </Container>

      <Container className="grid gap-10 py-12 sm:grid-cols-2 md:grid-cols-4">
        <div className="sm:col-span-2 md:col-span-1">
          <Link href="/" className="flex items-center gap-2 text-fg">
            <RadioTower className="h-5 w-5 text-accent" aria-hidden="true" />
            <span className="text-[15px] font-semibold tracking-tight">Boostwire</span>
          </Link>
          <p className="mt-3 max-w-xs text-sm leading-6 text-fg-muted">
            The rights-control desk for creator content used as paid ads. We show you exactly what we know,
            who told us, and when they said it.
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Product</p>
          <ul className="mt-3 space-y-2.5">
            {PRODUCT_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="text-sm text-fg-muted hover:text-fg">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Legal</p>
          <ul className="mt-3 space-y-2.5">
            {LEGAL_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="text-sm text-fg-muted hover:text-fg">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Evidence grades</p>
          <p className="mt-3 text-sm leading-6 text-fg-muted">
            Unknown, creator-declared, buyer-observed, corroborated, conflicting, stale. No TikTok, Meta, or
            Google integration. We never say verified.
          </p>
        </div>
      </Container>

      <Container className="flex flex-col gap-3 border-t border-border py-6 text-xs text-fg-subtle sm:flex-row sm:items-center sm:justify-between">
        <p>© 2026 Boostwire. A rights-control desk for creator-sourced advertising.</p>
        <p>All product screens on this site show synthetic data.</p>
      </Container>
    </footer>
  );
}
