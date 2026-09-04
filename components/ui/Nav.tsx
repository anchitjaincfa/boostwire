"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu, X, RadioTower } from "lucide-react";
import { cn } from "@/lib/cn";
import { Container } from "./Container";
import { Button } from "./Button";

const LINKS = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/for-brands", label: "For brands" },
  { href: "/for-creators", label: "For creators" },
  { href: "/pricing", label: "Pricing" },
  { href: "/faq", label: "FAQ" },
];

export function Nav() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/90 backdrop-blur">
      <Container className="flex h-16 items-center justify-between">
        <Link href="/" className="flex items-center gap-2 text-fg" onClick={() => setOpen(false)}>
          <RadioTower className="h-5 w-5 text-accent" aria-hidden="true" />
          <span className="text-[15px] font-semibold tracking-tight">Boostwire</span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-control px-3 py-2 text-sm font-medium text-fg-muted transition-colors hover:bg-bg-sunken hover:text-fg"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden md:block">
          <Button href="/pricing" size="sm">
            See pricing
          </Button>
        </div>

        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center rounded-control text-fg md:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
        </button>
      </Container>

      <div
        id="mobile-nav"
        className={cn(
          "border-t border-border bg-bg md:hidden",
          open ? "block" : "hidden",
        )}
      >
        <Container as="div" className="flex flex-col gap-1 py-3">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className="rounded-control px-3 py-2.5 text-sm font-medium text-fg-muted hover:bg-bg-sunken hover:text-fg"
            >
              {link.label}
            </Link>
          ))}
          <Button href="/pricing" size="sm" className="mt-2 w-full" onClick={() => setOpen(false)}>
            See pricing
          </Button>
        </Container>
      </div>
    </header>
  );
}
