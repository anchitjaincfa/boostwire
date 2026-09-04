import type { Metadata } from "next";
import { Check } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Callout } from "@/components/ui/Callout";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Illustrative pricing: a clearing fee per cleared post, plus a monthly rights-monitoring subscription.",
};

interface Tier {
  name: string;
  monitoring: string;
  period: string;
  postsIncluded: string;
  features: readonly string[];
  /** Optional: only the recommended tier sets this. */
  highlight?: boolean;
}

const TIERS: readonly Tier[] = [
  {
    name: "Starter",
    monitoring: "$400",
    period: "/month",
    postsIncluded: "Up to 15 monitored authorizations",
    features: [
      "Ranked posts for one brand",
      "Clearing outreach and terms tracking",
      "Three-clock monitoring, daily checks",
      "Email alerts on divergence",
    ],
  },
  {
    name: "Growth",
    monitoring: "$1,100",
    period: "/month",
    postsIncluded: "Up to 60 monitored authorizations",
    features: [
      "Everything in Starter",
      "Ranked posts for up to 3 brands",
      "Conflicting-evidence review queue",
      "Shared access for media buying + legal",
    ],
    highlight: true,
  },
  {
    name: "Scale",
    monitoring: "Custom",
    period: "",
    postsIncluded: "Unlimited monitored authorizations",
    features: [
      "Everything in Growth",
      "Unlimited brands",
      "Dedicated rights-desk contact",
      "Custom evidence-freshness SLAs",
    ],
  },
] as const;

export default function PricingPage() {
  return (
    <>
      <section className="border-b border-border bg-bg-raised py-16 sm:py-20">
        <Container narrow>
          <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">Pricing</p>
          <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            Two line items: clearing, and staying cleared
          </h1>
          <p className="mt-4 text-lg leading-8 text-fg-muted">
            A per-post fee for the work of clearing rights with a creator, and a monthly subscription for
            watching the three clocks after the ad goes live.
          </p>
        </Container>
      </section>

      <section className="py-8">
        <Container>
          <Callout tone="warning" title="These numbers are illustrative">
            Every figure on this page is a placeholder used to show how the pricing model reads, not a live
            quote. Actual clearing fees and subscription pricing depend on post volume, brand count, and
            monitoring SLA, and would be set in a commercial conversation.
          </Callout>
        </Container>
      </section>

      <section className="pb-16 sm:pb-20">
        <Container>
          <SectionHeading
            eyebrow="Clearing fee"
            title="$60 per cleared post"
            description="Charged once a creator accepts terms and delivers a valid authorization. Nothing is charged for outreach that doesn't convert. Illustrative figure."
            className="mb-6"
          />
          <Table>
            <THead>
              <TR>
                <TH>What&rsquo;s included</TH>
                <TH>Detail</TH>
              </TR>
            </THead>
            <TBody>
              <TR>
                <TD className="font-medium text-fg">Outreach and negotiation</TD>
                <TD>Terms proposal sent to the creator, with counters tracked until accepted or declined.</TD>
              </TR>
              <TR>
                <TD className="font-medium text-fg">Authorization validation</TD>
                <TD>Confirms the code or grant is scoped to the advertiser and ad account it was cleared for.</TD>
              </TR>
              <TR>
                <TD className="font-medium text-fg">Specimen licence record</TD>
                <TD>A written record of the accepted terms, timestamped, attached to the authorization.</TD>
              </TR>
            </TBody>
          </Table>
        </Container>
      </section>

      <section className="border-t border-border bg-bg-raised py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="Rights-monitoring subscription"
            title="Monthly, priced by how many authorizations you keep live"
            description="Covers the ongoing work: daily checks across the three clocks, alerts on divergence, and a review queue for anything that comes back conflicting. Illustrative figures throughout."
            className="mb-10"
          />
          <div className="grid gap-6 lg:grid-cols-3">
            {TIERS.map((tier) => (
              <Card key={tier.name} className={tier.highlight ? "border-accent" : undefined}>
                <CardHeader>
                  <CardTitle>{tier.name}</CardTitle>
                  <div className="mt-3 flex items-baseline gap-1">
                    <span className="font-mono text-3xl font-semibold text-fg">{tier.monitoring}</span>
                    <span className="text-sm text-fg-subtle">{tier.period}</span>
                  </div>
                  <CardDescription>{tier.postsIncluded}</CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2.5">
                    {tier.features.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm text-fg-muted">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
                <CardFooter>
                  <Button href="/for-brands" variant={tier.highlight ? "primary" : "secondary"} className="w-full">
                    Talk to us
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container narrow>
          <Callout tone="info" title="What's not priced here">
            Boostwire does not charge creators. The clearing fee and the monitoring subscription are billed to
            the brand. What creators receive for their rights is set per deal, stated in the terms shown before
            they accept, and paid on the timing agreed in that deal &mdash; see{" "}
            <a href="/for-creators">for creators</a>.
          </Callout>
        </Container>
      </section>
    </>
  );
}
