import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Straight answers, including the one everyone eventually asks: do you have a TikTok integration?",
};

const FAQS: { q: string; a: React.ReactNode }[] = [
  {
    q: "Do you have a TikTok integration?",
    a: (
      <>
        <p>
          No. Boostwire does not connect to TikTok’s, Meta’s, or Google’s ad or content APIs. We cannot pull
          your ad account and confirm a flight is live on our own, and we don’t claim to.
        </p>
        <p className="mt-3">
          That’s deliberate. An integration would let us assert things with more apparent confidence than we
          actually have &mdash; a synced dashboard that says “live” can be wrong for reasons neither side
          notices for days. Instead, Boostwire asks both the brand and the creator what they observe, grades
          how fresh and how corroborated that is, and shows you the grade instead of a false green checkmark.
          When you see “corroborated,” it means two people said the same thing recently, not that a script
          checked a database.
        </p>
      </>
    ),
  },
  {
    q: "What happens when rights expire while ads are still running?",
    a: (
      <>
        <p>
          This is the state Boostwire is built to catch. The licence window, the platform’s authorization
          window, and the actual flight window are tracked separately, and a licence expiring while the flight
          is still delivering is flagged the day it happens as the most severe state the system produces:
          unlicensed advertising in progress.
        </p>
        <p className="mt-3">
          Boostwire cannot pull the ad itself &mdash; we have no platform integration. What we do is alert the
          brand’s media team and the creator at the same time, with the dates and the evidence behind them, so
          someone with account access can pause the ad or execute a re-up before more spend runs against an
          expired agreement.
        </p>
      </>
    ),
  },
  {
    q: "Why show 'conflicting' instead of just picking a side?",
    a: "Because picking a side would be a guess dressed up as a fact. When a creator and a buyer both attest and disagree, the honest answer is that Boostwire doesn't know which one is right, and that disagreement itself is the most actionable signal we can produce. It gets a distinct alarm treatment, not a rounding-error shrug.",
  },
  {
    q: "What counts as 'buyer-observed' versus 'corroborated'?",
    a: "Buyer-observed means the brand's team reported a fact and the creator hasn't confirmed it. Corroborated means both the creator and the buyer reported the same fact, and both reports are still inside their freshness window. Corroborated is the only grade that renders green, and it degrades to stale automatically once either side's evidence ages out.",
  },
  {
    q: "Can a creator revoke an authorization after it's been granted?",
    a: "Yes, at any time, through the platform's own controls. Boostwire has no ability to prevent that and doesn't try to. What it does is detect the revocation showing up against a flight that's still delivering, and flag the gap between when the grant ended and when spend actually stopped.",
  },
  {
    q: "Does a private video really go public once it's promoted?",
    a: "On TikTok, yes. Promoting a private video as a Spark Ad makes it public for the duration of the promotion, and it cannot be switched back to private while the ad is running. This is a platform mechanic, not a Boostwire policy, and every clearing request involving a private post states it plainly before the creator accepts.",
  },
  {
    q: "Do you take a cut of what creators are paid?",
    a: "No. Boostwire charges the brand a clearing fee per cleared post and a monthly rights-monitoring subscription. What a creator is paid for 30 days of ad rights is a term set in that specific deal and goes to the creator in full, on the payment timing stated in the accepted terms.",
  },
  {
    q: "What if a brand wants to edit a creator's video for the ad?",
    a: "Only if the creator explicitly agreed to it. Whether edits or cutdowns are allowed is one of the terms stated in every clearing request, and the default position if it isn't addressed is no, not a silent yes.",
  },
  {
    q: "Is this legal advice?",
    a: "No. Boostwire's specimen licence and the terms structure on this site are illustrative. Brands and creators should have their own counsel review any agreement before signing it. See the creator licence specimen page for the exact disclosure.",
  },
];

export default function FaqPage() {
  return (
    <section className="py-16 sm:py-20">
      <Container narrow>
        <SectionHeading
          eyebrow="FAQ"
          title="Questions people actually ask"
          description="Including the ones about what Boostwire deliberately doesn't do."
          className="mb-10"
        />
        <div className="divide-y divide-border border-t border-border">
          {FAQS.map((item) => (
            <details key={item.q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-medium text-fg marker:content-none">
                {item.q}
                <span
                  aria-hidden="true"
                  className="ml-4 shrink-0 text-lg text-fg-subtle transition-transform group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <div className="mt-3 max-w-2xl text-sm leading-6 text-fg-muted">{item.a}</div>
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}
