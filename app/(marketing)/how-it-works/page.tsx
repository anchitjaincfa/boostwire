import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Callout } from "@/components/ui/Callout";
import { EvidenceBadge } from "@/components/ui/EvidenceBadge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { Button } from "@/components/ui/Button";
import { DEMO_BRAND, DEMO_RANKED_POSTS, DEMO_CLOCK_EXAMPLE } from "@/lib/demo-data";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "From sourcing the organic post through clearing rights, delivering the authorization, and monitoring the three clocks that keep an ad legal.",
};

const STEPS = [
  {
    n: "01",
    title: "Source the posts already about the brand",
    body: "Boostwire starts from organic posts that already mention the brand or the product, not from a creator discovery tool. It ranks them by what would make a good ad: relevance to the product, how the post performed organically, and how clean the usage rights are likely to be.",
  },
  {
    n: "02",
    title: "Clear rights with the creator, in writing",
    body: "Each ranked post gets an outreach that states the actual terms up front: advertiser, product, ad accounts, flight window, geos, max spend, and whether edits are allowed. The creator accepts, counters, or declines. Nothing moves to delivery on a verbal or DM-only agreement.",
  },
  {
    n: "03",
    title: "Deliver the authorization into the named account",
    body: "Once terms are accepted, the creator generates the platform's authorization (for TikTok, a Spark Ads code) scoped to the specific advertiser and ad account it was cleared for. Boostwire checks the scoping before it reaches your media team, not after the ad has launched.",
  },
  {
    n: "04",
    title: "Monitor the three clocks until the flight ends",
    body: "From launch, Boostwire tracks the licence window, the authorization window, and the flight window against each other. When they're still aligned, that's unremarkable. When they split, that's the thing you're paying us to catch.",
  },
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <section className="border-b border-border bg-bg-raised py-16 sm:py-20">
        <Container narrow>
          <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">
            How it works
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            From an organic post to a live, accountable ad
          </h1>
          <p className="mt-4 text-lg leading-8 text-fg-muted">
            Four steps, run for every post a brand wants to promote. None of them skip the part where a human
            agrees to specific terms before an ad account touches anything.
          </p>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container>
          <div className="space-y-10">
            {STEPS.map((step) => (
              <div key={step.n} className="grid gap-4 border-b border-border pb-10 last:border-b-0 last:pb-0 sm:grid-cols-[5rem_1fr] sm:gap-8">
                <span className="font-mono text-3xl font-semibold text-accent">{step.n}</span>
                <div>
                  <h2 className="text-xl font-semibold tracking-tight text-fg">{step.title}</h2>
                  <p className="mt-2 max-w-2xl text-base leading-7 text-fg-muted">{step.body}</p>
                </div>
              </div>
            ))}
          </div>
        </Container>
      </section>

      <section className="border-y border-border bg-bg-raised py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="Step 1 in detail"
            title="Ranking, not just listing"
            description={`Example output for ${DEMO_BRAND}. Rank score weighs organic performance, product relevance, and how clean the rights picture already looks. Rows with older or one-sided evidence rank lower even if the post itself performed well.`}
            className="mb-8"
          />
          <Table>
            <THead>
              <TR>
                <TH>Creator</TH>
                <TH>Posted</TH>
                <TH>Organic views</TH>
                <TH>Rank score</TH>
                <TH>Evidence</TH>
              </TR>
            </THead>
            <TBody>
              {DEMO_RANKED_POSTS.map((post) => (
                <TR key={post.id}>
                  <TD className="font-medium text-fg">{post.creatorHandle}</TD>
                  <TD>{post.postedAt}</TD>
                  <TD className="font-mono">{post.organicViews.toLocaleString("en-US")}</TD>
                  <TD className="font-mono">{post.rankScore}</TD>
                  <TD>
                    <EvidenceBadge grade={post.grade} observer={post.observer} observedAt={post.observedAt} size="sm" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="Steps 3 and 4 in detail"
            title="One authorization, three clocks, tracked from day one"
            description="Worked example: a 30-day licence for a single post, running as a Spark Ad. The flight almost always outlasts the calendar month because ad platforms don't stop spend the instant a licence date passes."
            className="mb-8"
          />
          <div className="overflow-x-auto">
            <div className="min-w-[40rem] space-y-3">
              <ClockRow
                label="Licence window"
                sub="signed agreement"
                start={DEMO_CLOCK_EXAMPLE.licenceWindow.start}
                end={DEMO_CLOCK_EXAMPLE.licenceWindow.end}
                barClass="bg-accent"
              />
              <ClockRow
                label="Authorization window"
                sub="platform grant, revocable by the creator"
                start={DEMO_CLOCK_EXAMPLE.authorizationWindow.start}
                end={DEMO_CLOCK_EXAMPLE.authorizationWindow.end}
                barClass="bg-fg-muted"
              />
              <ClockRow
                label="Flight window"
                sub="ad actually delivering"
                start={DEMO_CLOCK_EXAMPLE.flightWindow.start}
                end={DEMO_CLOCK_EXAMPLE.flightWindow.end}
                barClass="bg-warning"
                overhang
              />
            </div>
          </div>

          <Callout tone="warning" title="Read this chart the way we do" className="mt-6">
            The flight window here runs three days past the licence and authorization windows. That gap is the
            entire product. On day 31, the ad is still spending on an expired licence until someone pulls it.
            Boostwire flags the day the licence lapses, not the day someone notices the invoice.
          </Callout>

          <Callout tone="danger" title="If the gap goes the other way" className="mt-4">
            A revoked authorization with the licence still nominally active is just as dangerous in the other
            direction: the agreement says the brand can run the ad, but the platform grant that actually lets
            it deliver is gone. Ads Manager will usually stop delivering on its own here &mdash; Boostwire&rsquo;s job
            is confirming that happened, not assuming it.
          </Callout>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container className="flex flex-col items-center gap-6 text-center">
          <h2 className="text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
            See the brand side or the creator side
          </h2>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button href="/for-brands" size="lg">
              For brands
            </Button>
            <Button href="/for-creators" variant="secondary" size="lg">
              For creators
            </Button>
          </div>
        </Container>
      </section>
    </>
  );
}

function ClockRow({
  label,
  sub,
  start,
  end,
  barClass,
  overhang = false,
}: {
  label: string;
  sub: string;
  start: string;
  end: string;
  barClass: string;
  overhang?: boolean;
}) {
  return (
    <div className="flex items-center gap-4">
      <div className="w-48 shrink-0">
        <p className="text-sm font-medium text-fg">{label}</p>
        <p className="text-xs text-fg-subtle">{sub}</p>
      </div>
      <div className="relative h-8 flex-1 rounded-control bg-bg-sunken">
        <div
          className={`absolute inset-y-0 left-0 rounded-control ${barClass}`}
          style={{ width: overhang ? "92%" : "78%" }}
        />
      </div>
      <div className="w-40 shrink-0 text-right font-mono text-xs text-fg-subtle">
        {start} &rarr; {end}
      </div>
    </div>
  );
}
