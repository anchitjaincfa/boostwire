import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Callout } from "@/components/ui/Callout";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";

export const metadata: Metadata = {
  title: "For creators",
  description:
    "Exactly what you're agreeing to before you generate an authorization code: advertiser, accounts, dates, spend, and your cancellation rights.",
};

const CONSENT_ITEMS = [
  { term: "Advertiser and product", detail: "The exact company and the exact product or campaign your post will promote. Not \"a brand partner,\" the actual name." },
  { term: "Ad accounts", detail: "The specific ad account ID(s) allowed to run your post. Your authorization is not valid for any account outside this list." },
  { term: "Flight dates", detail: "The start and end date the ad is allowed to run. This is what Boostwire tracks against the licence you signed." },
  { term: "Geos", detail: "Which countries or regions the ad can target. A brand cannot expand targeting beyond what you agreed to without asking again." },
  { term: "Max spend", detail: "The most the brand can spend behind your post. Terms state a ceiling, not an open-ended budget." },
  { term: "Landing page and CTA", detail: "Where the ad sends people and what it asks them to do. You see this before you accept, not after the ad is live." },
  { term: "Edits and cutdowns", detail: "Whether the brand may trim, caption, or re-cut your video for the ad, stated explicitly. Default is no unless you agree to it." },
  { term: "Comment moderation", detail: "Who can hide or delete comments on the ad version of your post while it's promoted, and whether that carries back to your organic post." },
  { term: "Payment timing", detail: "When you get paid relative to when the ad starts, not relative to when the campaign wraps." },
  { term: "Cancellation rights", detail: "How you end the arrangement early, and what happens to spend already committed when you do." },
  { term: "Affiliate commission", detail: "Whether any affiliate or commission arrangement tied to your original post continues once it's running as a paid ad, stated per deal." },
];

export default function ForCreatorsPage() {
  return (
    <>
      <section className="border-b border-border bg-bg-raised py-16 sm:py-20">
        <Container narrow>
          <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">
            For creators
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            You should know exactly what you&rsquo;re agreeing to. Here it is.
          </h1>
          <p className="mt-4 text-lg leading-8 text-fg-muted">
            When a brand wants to run your post as an ad, you generate the authorization. That&rsquo;s real consent,
            not a formality, and it should be informed. Below is everything Boostwire requires a brand to state
            before any request reaches you.
          </p>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeading
            eyebrow="Before you generate a code"
            title="Eleven things every clearing request must state"
            description="No request reaches you without all eleven filled in. If a term is missing, the request doesn't send."
            className="mb-8"
          />
          <Table>
            <THead>
              <TR>
                <TH>What you&rsquo;re told</TH>
                <TH>What it means for you</TH>
              </TR>
            </THead>
            <TBody>
              {CONSENT_ITEMS.map((item) => (
                <TR key={item.term}>
                  <TD className="font-medium text-fg">{item.term}</TD>
                  <TD>{item.detail}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Container>
      </section>

      <section className="border-y border-border bg-bg-raised py-16 sm:py-20">
        <Container narrow>
          <Callout tone="warning" title="The TikTok fact nobody mentions upfront">
            If your video is set to private and a brand promotes it as a Spark Ad, TikTok makes it public for the
            duration of the promotion. You cannot switch it back to private while the ad is running &mdash; the
            platform enforces this, not Boostwire, and not the brand. If that matters to you, decide before you
            generate the code, not after the ad has launched. Boostwire states this plainly in every clearing
            request that touches a private post.
          </Callout>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container className="grid gap-10 lg:grid-cols-2">
          <SectionHeading
            eyebrow="What doesn't change"
            title="Your organic post stays yours"
            description="An ad authorization is a limited, revocable grant. It is not a transfer of the underlying content."
          />
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>You can revoke it</CardTitle>
                <CardDescription>
                  The authorization lives in your account. You can pull it at any time, for any reason, through
                  the platform&rsquo;s own controls. Boostwire cannot stop you and does not try to.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Revoking doesn&rsquo;t stop the ad instantly</CardTitle>
                <CardDescription>
                  Ad platforms typically take some time to actually halt delivery after a grant is pulled. That
                  gap is real. Boostwire tracks it as part of the authorization window, and flags a flight that
                  keeps running past a revoked grant.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Terms outlive the handshake</CardTitle>
                <CardDescription>
                  Whatever spend cap, geo list, and flight dates you accepted are the ones Boostwire checks the
                  running ad against &mdash; not a verbal understanding from the outreach message.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>
        </Container>
      </section>

      <section className="py-16 sm:py-20">
        <Container className="flex flex-col items-center gap-6 text-center">
          <h2 className="text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
            Read the full specimen licence
          </h2>
          <p className="max-w-xl text-base leading-7 text-fg-muted">
            Every clearing request is built from a template like this one. It&rsquo;s marked as a specimen because
            actual terms vary deal to deal, but the structure and the rights you keep don&rsquo;t.
          </p>
          <Button href="/legal/creator-license" size="lg" variant="secondary">
            View the specimen licence
          </Button>
        </Container>
      </section>
    </>
  );
}
