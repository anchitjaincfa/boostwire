import type { Metadata } from "next";
import "./globals.css";

/**
 * Root layout. Kept minimal on purpose: this scaffold owns only the
 * (marketing) route group, so no route-wide caching or security headers
 * are declared here. If this app already has a root layout elsewhere,
 * merge globals.css and this metadata block into it instead of keeping
 * both.
 */
export const metadata: Metadata = {
  title: {
    default: "Boostwire — rights control for creator ads",
    template: "%s — Boostwire",
  },
  description:
    "Boostwire clears ad rights on creators' organic posts, delivers a launch-ready authorization into a named ad account, and proves rights stay live for as long as the ad does.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
