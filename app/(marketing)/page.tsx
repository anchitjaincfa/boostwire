import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ListOrdered, HandCoins, FileCheck2, CalendarClock, ShieldAlert } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Callout } from "@/components/ui/Callout";
import { EvidenceBadge, type EvidenceGrade, EVIDENCE_GRADE_COPY } from "@/components/ui/EvidenceBadge";
import { Stat } from "@/components/ui/Stat";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { DEMO_BRAND, DEMO_RANKED_POSTS, DEMO_CLOCK_EXAMPLE } from "@/lib/demo-data";

export const metadata: Metadata = {
  description:
    "Boostwire sources the organic posts your customers already made, clears ad rights with each creator, and delivers a launch-ready authorization into your named ad account.",
};

const PRIMITIVES = [
  {
    icon: ListOrdered,
    title: "Ranked posts about the brand",
    body: "Every organic post that mentions the brand, ordered by what would make it a good ad, not by follower count.",
  },
  {
    icon: HandCoins,
    title: "What each creator wants",
    body: "A price and a set of terms for 30 days of ad rights, stated by the creator before anyone drafts a media plan.",
  },
  {
    icon: FileCheck2,
    title: "A launch-ready authorization",
    body: "The code or grant your ad account needs, delivered against the exact advertiser, product, and account it was cleared for.",
  },
  {
    icon: CalendarClock,
    title: "The date it expires",
    body: "Set on day one, tracked every day after, so re-up is a decision you make on purpose, not a surprise the platform hands you.",
  },
] as const;

const GRADE_ORDER: EvidenceGrade[] = [
  "unknown",
  "creator_declared",
  "buyer_observed",
  "corroborated",
  "conflicting",
  "stale",
];

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="border-b border-border bg-bg-raised">
        <Container className="grid gap-10 py-16 sm:py-20 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:py-24">
          <div>
            <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">
              Rights control for creator ads
            </p>
            <h1 className="text-3xl font-semibold leading-tight tracking-tight text-fg sm:text-4xl lg:text-5xl">
              Run your customers&rsquo; organic posts as ads without losing track of who said yes.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-8 text-fg-muted">
              Boostwire finds the posts worth running, clears rights with each creator directly, and hands your
              media team an authorization built for the ad account it has to run in. Then it keeps watching,
              because a licence, a platform grant, and a live flight are three different clocks and only one of
              them is in your control.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button href="/how-it-works" size="lg">
                See how it works
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button href="/pricing" variant="secondary" size="lg">
                View pricing
              </Button>
            </div>
            <p className="mt-6 text-sm text-fg-subtle">
              No TikTok, Meta, or Google integration. We tell you exactly what we know and who told us &mdash;
              see why that&rsquo;s the point in the{" "}
              <Link href="/faq" className="text-accent underline underline-offset-2">
                FAQ
              </Link>
              .
            </p>
          </div>

          <Card className="p-1">
            <CardHeader className="pb-3">
              <CardTitle className="font-mono text-xs uppercase tracking-wide text-fg-subtle">
                Ranked posts &middot; {DEMO_BRAND} &middot; demo data
              </CardTitle>
            </CardHeader>
            <div className="space-y-2 px-3 pb-3">
              {DEMO_RANKED_POSTS.slice(0, 3).map((post) => (
                <div
                  key={post.id}
                  className="rounded-control border border-border bg-bg px-3.5 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-fg">{post.creatorHandle}</span>
                    <span className="font-mono text-xs text-fg-subtle">score {post.rankScore}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-5 text-fg-muted">{post.postCaption}</p>
                  <div className="mt-2">
                    <EvidenceBadge grade={post.grade} observer={post.observer} observedAt={post.observedAt} size="sm" />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </Container>
      </section>

      {/* The problem */}
      <section className="py-16 sm:py-20">
        <Container className="grid gap-10 lg:grid-cols-2 lg:gap-16">
          <SectionHeading
            eyebrow="The problem"
            title="Spark Ads work. Getting the code doesn't scale."
            description="TikTok's Spark Ads let a brand run a creator's own organic video as an ad, keeping the likes, comments, and handle. The creator generates an authorization code and hands it over. That mechanic is simple. Getting fifty creators to generate fifty codes, on time, with terms both sides actually agreed to, is not."
          />
          <div className="space-y-4 text-base leading-7 text-fg-muted">
            <p>
              Today that process runs in direct messages, one creator at a time. Someone on the brand side finds
              a post, guesses at a fair price, negotiates over DM, waits for a code, and pastes it into Ads
              Manager before anyone writes down what was actually agreed to.
            </p>
            <p>
              Nothing tracks whether the agreement, the platform grant, and the running ad still line up after
              day one. Most teams find out they&rsquo;ve drifted when a creator asks why an ad using their face
              is still live a week after they thought the deal ended.
            </p>
            <p className="text-fg">
              Boostwire is the desk that sources the posts, clears the rights, delivers the authorization, and
              then keeps checking &mdash; instead of trusting that everyone remembers what a DM thread from six
              weeks ago said.
            </p>
          </div>
        </Container>
      </section>

      {/* Four primitives */}
      <section className="border-y border-border bg-bg-raised py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="What you get"
            title="Four things, every time, for every brand"
            description="Not a dashboard of vanity metrics. Four concrete deliverables that a media buyer and a legal reviewer can both act on."
            align="center"
            className="mb-12"
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PRIMITIVES.map((p) => (
              <Card key={p.title}>
                <CardHeader>
                  <p.icon className="mb-3 h-5 w-5 text-accent" aria-hidden="true" />
                  <CardTitle>{p.title}</CardTitle>
                  <CardDescription>{p.body}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </Container>
      </section>

      {/* Three clocks */}
      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="The core idea"
            title="Three clocks, and almost nobody tracks the gap between them"
            description="A signed agreement, a platform's own grant of rights, and the ad that's actually running are three separate facts with three separate end dates. Boostwire tracks all three against each other, by name."
            className="mb-10"
          />

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <p className="font-mono text-xs uppercase tracking-wide text-fg-subtle">Clock 1</p>
                <CardTitle className="mt-1">Licence window</CardTitle>
                <CardDescription>
                  What the signed agreement between brand and creator says: {DEMO_CLOCK_EXAMPLE.licenceWindow.start} to{" "}
                  {DEMO_CLOCK_EXAMPLE.licenceWindow.end}. This is a contract fact, not a platform fact.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <p className="font-mono text-xs uppercase tracking-wide text-fg-subtle">Clock 2</p>
                <CardTitle className="mt-1">Authorization window</CardTitle>
                <CardDescription>
                  What the platform actually granted. The creator can revoke this unilaterally at any time,
                  regardless of what the agreement says, because it lives in their account, not the brand&rsquo;s.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <p className="font-mono text-xs uppercase tracking-wide text-fg-subtle">Clock 3</p>
                <CardTitle className="mt-1">Flight window</CardTitle>
                <CardDescription>
                  When the ad actually delivered: {DEMO_CLOCK_EXAMPLE.flightWindow.start} to{" "}
                  {DEMO_CLOCK_EXAMPLE.flightWindow.end}. Ad platforms are slow to stop spend on their own schedule,
                  not the licence&rsquo;s.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>

          <Callout tone="danger" title="The dangerous state" className="mt-8">
            The three clocks are supposed to move together. They don&rsquo;t always. The worst divergence is a
            licence that has expired while the ad is still live &mdash; that is unlicensed advertising, running
            in production, on someone else&rsquo;s account, with their name on it. Boostwire is built to surface
            that state the moment the clocks split, not at the quarterly audit.
          </Callout>
        </Container>
      </section>

      {/* Honesty principle */}
      <section className="border-y border-border bg-bg-raised py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="How we talk about facts"
            title="We have no TikTok, Meta, or Google integration. On purpose."
            description="Boostwire doesn't sit inside the platforms it talks about. So it never tells you something is 'verified' when what actually happened is that one side of a two-sided fact said so. Every fact on the platform carries a grade, an observer, and a timestamp, rendered through one component everywhere it appears."
            className="mb-10"
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {GRADE_ORDER.map((grade) => (
              <div key={grade} className="rounded-card border border-border bg-bg p-4">
                <EvidenceBadge grade={grade} observer={grade === "unknown" ? undefined : "creator"} observedAt={grade === "unknown" ? undefined : "2026-08-30"} />
                <p className="mt-3 text-sm leading-6 text-fg-muted">{EVIDENCE_GRADE_COPY[grade]}</p>
              </div>
            ))}
          </div>
          <p className="mt-8 max-w-2xl text-sm leading-6 text-fg-subtle">
            Green renders for exactly one grade: corroborated, meaning both sides attest and both attestations
            are still fresh. Conflicting gets its own alarm treatment, not a softer version of stale &mdash;
            because two parties actively disagreeing is the state most worth a human&rsquo;s attention, not the
            one to bury.
          </p>
        </Container>
      </section>

      {/* Ranked posts preview table */}
      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="What it looks like"
            title="A ranked list, not a folder of DMs"
            description={`Illustrative output for ${DEMO_BRAND}. Every row is synthetic.`}
            className="mb-8"
          />
          <Table>
            <THead>
              <TR>
                <TH>Creator</TH>
                <TH>Post</TH>
                <TH>Rank score</TH>
                <TH>Rights ask</TH>
                <TH>Evidence</TH>
              </TR>
            </THead>
            <TBody>
              {DEMO_RANKED_POSTS.map((post) => (
                <TR key={post.id}>
                  <TD className="font-medium text-fg">{post.creatorHandle}</TD>
                  <TD className="max-w-xs">{post.postCaption}</TD>
                  <TD className="font-mono">{post.rankScore}</TD>
                  <TD>{post.rightsAsk}</TD>
                  <TD>
                    <EvidenceBadge grade={post.grade} observer={post.observer} observedAt={post.observedAt} size="sm" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Container>
      </section>

      {/* Stats strip */}
      <section className="border-y border-border bg-bg-raised py-14">
        <Container className="grid gap-8 sm:grid-cols-3">
          <Stat value="3" label="clocks tracked per authorization" hint="licence, platform grant, flight" />
          <Stat value="6" label="evidence grades" hint="never fewer than grade, observer, and date" />
          <Stat value="0" label="platform integrations" hint="by design, see the FAQ" />
        </Container>
      </section>

      {/* Final CTA */}
      <section className="py-16 sm:py-20">
        <Container className="flex flex-col items-center gap-6 text-center">
          <ShieldAlert className="h-8 w-8 text-accent" aria-hidden="true" />
          <SectionHeading
            title="See where your live ads and your live rights have already drifted apart"
            description="Boostwire is built for the brand and the creator side of this problem separately. Start with the one that matches you."
            align="center"
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button href="/for-brands" size="lg">
              I run ads
            </Button>
            <Button href="/for-creators" variant="secondary" size="lg">
              I make the content
            </Button>
          </div>
        </Container>
      </section>
    </>
  );
}
