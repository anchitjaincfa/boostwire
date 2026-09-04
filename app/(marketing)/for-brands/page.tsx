import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Callout } from "@/components/ui/Callout";
import { EvidenceBadge } from "@/components/ui/EvidenceBadge";
import { Button } from "@/components/ui/Button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";

export const metadata: Metadata = {
  title: "For brands",
  description:
    "Deliver authorizations into a named ad account, keep flight, licence, and platform-grant windows aligned, and know the day they drift apart.",
};

const REQUIREMENTS = [
  { field: "Advertiser of record", detail: "The exact legal entity and ad account ID the authorization is scoped to. Not a placeholder, not \"TBD.\"" },
  { field: "Product or campaign", detail: "What the ad is actually promoting, stated in language the creator sees before they accept." },
  { field: "Flight dates", detail: "Intended start and end. Boostwire compares this against the licence window and the actual delivery dates." },
  { field: "Geos and spend cap", detail: "Where the ad can run and the maximum spend behind it, so the creator isn't agreeing to an open-ended commitment." },
  { field: "Landing page and CTA", detail: "What the click leads to. Part of what the creator is consenting to, not an implementation detail added later." },
];

export default function ForBrandsPage() {
  return (
    <>
      <section className="border-b border-border bg-bg-raised py-16 sm:py-20">
        <Container narrow>
          <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">
            For brands
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            An authorization that launches, into the account you actually named
          </h1>
          <p className="mt-4 text-lg leading-8 text-fg-muted">
            Boostwire sources the organic posts already mentioning your product, clears usage rights with each
            creator against terms you set, and delivers a launch-ready authorization scoped to your ad account.
            Then it keeps checking that the licence, the platform grant, and the flight still agree with each
            other for as long as the ad runs.
          </p>
          <div className="mt-8">
            <Button href="/pricing" size="lg">
              View pricing
            </Button>
          </div>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="What you set"
            title="Named accounts, not shared logins"
            description="Every clearing request Boostwire sends to a creator carries the specific terms below. Nothing is negotiated loosely and formalized later &mdash; the creator sees these before they accept anything."
            className="mb-8"
          />
          <Table>
            <THead>
              <TR>
                <TH>You provide</TH>
                <TH>Why it matters</TH>
              </TR>
            </THead>
            <TBody>
              {REQUIREMENTS.map((r) => (
                <TR key={r.field}>
                  <TD className="font-medium text-fg">{r.field}</TD>
                  <TD>{r.detail}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Container>
      </section>

      <section className="border-y border-border bg-bg-raised py-16 sm:py-20">
        <Container className="grid gap-10 lg:grid-cols-2">
          <SectionHeading
            eyebrow="What you avoid"
            title="No shared inbox, no silent overrun"
            description="Rights management for creator ads usually lives in someone's DMs and a spreadsheet nobody opens after launch. Boostwire replaces both with a desk that treats expiry as a first-class fact."
          />
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Overrun alerts, not quarterly surprises</CardTitle>
                <CardDescription>
                  When a licence window ends while the flight is still delivering, that shows up the day it
                  happens, with the evidence behind it, not at your next compliance review.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Re-up as a decision, not a scramble</CardTitle>
                <CardDescription>
                  Expiry dates are visible from day one. Renewing a creator&rsquo;s rights is a scheduled task on your
                  media calendar, not a fire drill when someone notices the ad is still spending.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Evidence you can hand to legal</CardTitle>
                <CardDescription>
                  Every authorization carries who attested to what and when. If a creator disputes terms later,
                  you have a record, graded honestly rather than asserted as certain.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="Reading the evidence"
            title="What a corroborated authorization looks like next to a conflicting one"
            className="mb-8"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Healthy state</CardTitle>
                <div className="mt-3">
                  <EvidenceBadge grade="corroborated" observer="buyer + creator" observedAt="2026-09-01" />
                </div>
                <CardDescription className="mt-3">
                  Both the creator and the buyer attest to the same terms, and both attestations are inside
                  their freshness window. This is the only state that renders green.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Needs a human</CardTitle>
                <div className="mt-3">
                  <EvidenceBadge grade="conflicting" observer="buyer + creator" observedAt="2026-09-02" />
                </div>
                <CardDescription className="mt-3">
                  Both sides attested and they disagree, often on spend cap or flight end date. This is the
                  single most useful signal Boostwire produces &mdash; it means a conversation is overdue.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>

          <Callout tone="info" title="Worth repeating" className="mt-8">
            Boostwire does not connect to TikTok, Meta, or Google. It cannot pull your ad account and confirm a
            flight is live on its own. What it can do is compare what your team reports, what the creator
            reports, and how fresh each of those reports is &mdash; and tell you plainly which of those it&rsquo;s
            doing. See the <a href="/faq">FAQ</a> for why that&rsquo;s a feature, not a gap we&rsquo;re working around.
          </Callout>
        </Container>
      </section>
    </>
  );
}
