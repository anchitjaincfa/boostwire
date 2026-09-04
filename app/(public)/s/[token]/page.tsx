import type { Metadata } from "next";
import { CalendarClock, ShieldOff } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Callout } from "@/components/ui/Callout";
import { Badge } from "@/components/ui/Badge";
import { getSql } from "@/lib/db";
import { loadShortlistByToken, logShortlistEvent } from "@/lib/shortlist-data";
import { ShortlistInteractive } from "./ShortlistInteractive";

export const metadata: Metadata = {
  title: "Shortlist",
  robots: { index: false, follow: false },
};

/** This route is NEVER cached: a proposal must reflect the current price/expiry on every load. */
export const dynamic = "force-dynamic";

export default async function ShortlistPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let dbUnavailable = false;
  let shortlist: Awaited<ReturnType<typeof loadShortlistByToken>> = null;

  try {
    const sql = getSql();
    shortlist = await loadShortlistByToken(sql, token);
    if (shortlist && !shortlist.isExpired) {
      await logShortlistEvent(sql, shortlist.id, "opened");
    }
  } catch {
    dbUnavailable = true;
  }

  if (dbUnavailable) {
    return (
      <Container className="py-16">
        <Callout tone="warning" title="Not connected">
          Boostwire can&apos;t reach its database right now, so this shortlist can&apos;t be shown. Nothing was
          lost — reload in a moment.
        </Callout>
      </Container>
    );
  }

  if (!shortlist) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <ShieldOff className="mx-auto h-10 w-10 text-fg-subtle" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">This shortlist link isn&apos;t valid</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            The link may be mistyped, or the shortlist may have been withdrawn. Ask whoever sent it to you for a
            fresh one — a shortlist link cannot be guessed or reused from another one.
          </p>
        </div>
      </Container>
    );
  }

  if (shortlist.isExpired) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <CalendarClock className="mx-auto h-10 w-10 text-fg-subtle" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">This shortlist has expired</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            <span className="font-medium text-fg">{shortlist.title}</span> for {shortlist.brandName} expired
            {shortlist.expiresAt ? ` on ${new Date(shortlist.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` : ""}.
            Ask your Boostwire contact for a refreshed shortlist — prices and availability move, so an expired
            proposal is never re-shown as current.
          </p>
        </div>
      </Container>
    );
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-10 flex flex-wrap items-start justify-between gap-4">
        <SectionHeading
          as="h1"
          eyebrow={shortlist.brandName}
          title={shortlist.title}
          description={
            shortlist.note ??
            "A ranked set of organic posts your desk has cleared for outreach. Select the ones you want, and Boostwire will set up a destination and issue a handoff for each."
          }
        />
        <div className="flex flex-col items-end gap-2">
          <Badge tone="accent">{shortlist.posts.length} post{shortlist.posts.length === 1 ? "" : "s"}</Badge>
          {shortlist.expiresAt ? (
            <span className="text-xs text-fg-subtle">
              Valid through {new Date(shortlist.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
            </span>
          ) : null}
        </div>
      </div>

      {shortlist.posts.length === 0 ? (
        <Callout tone="neutral" title="Nothing shortlisted yet">
          This shortlist exists but has no posts attached to it yet. Check back once your Boostwire contact has
          added candidates.
        </Callout>
      ) : (
        <ShortlistInteractive token={token} posts={shortlist.posts} />
      )}

      <p className="mt-10 max-w-2xl text-xs leading-5 text-fg-subtle">
        No sign-in was required to view this page, and nothing on it can run an ad — it carries no ad-account
        code. A code only ever reaches an authenticated buyer who is a member of the destination it was issued
        to, and only after they explicitly reveal it on that destination&apos;s handoff page.
      </p>
    </Container>
  );
}
