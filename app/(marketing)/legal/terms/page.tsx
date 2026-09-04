import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Prose } from "@/components/ui/Prose";
import { Callout } from "@/components/ui/Callout";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "Specimen terms of service for the Boostwire demo. Not legal advice, not currently in force.",
};

export default function TermsPage() {
  return (
    <section className="py-16 sm:py-20">
      <Container narrow>
        <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Terms of service</h1>
        <p className="mt-3 text-sm text-fg-subtle">Specimen document. Last drafted September 4, 2026.</p>

        <Callout tone="warning" className="mt-8" title="Specimen document">
          This page is a demonstration template written for a synthetic product. It is not a binding agreement,
          has not been reviewed by counsel, and should not be relied on as legal advice or copied into a real
          commercial agreement without independent legal review.
        </Callout>

        <Prose className="mt-10">
          <h2>1. What Boostwire is</h2>
          <p>
            Boostwire is a rights-clearing and monitoring service that helps brands identify organic posts made
            by creators, negotiate terms for running those posts as paid advertising, and track whether the
            resulting authorization stays aligned with the underlying licence and the ad&rsquo;s actual delivery
            window. Boostwire does not operate, own, or control any advertising platform.
          </p>

          <h2>2. No platform integration</h2>
          <p>
            Boostwire has no direct API integration with TikTok, Meta, Google, or any other advertising or
            content platform. Facts about authorization status, flight delivery, and rights compliance are
            gathered from the brand and the creator directly and graded according to how corroborated and how
            recent that information is. Boostwire does not warrant that any platform-side fact is currently
            accurate; it warrants only that the evidence grade shown accurately reflects what was reported, by
            whom, and when.
          </p>

          <h2>3. Accounts and eligibility</h2>
          <p>
            Both brand-side users and creator-side users must provide accurate identifying information and hold
            the authority they represent themselves as holding &mdash; for brands, authority to bind the
            advertiser named in a clearing request; for creators, ownership or authorized control of the account
            generating any authorization.
          </p>

          <h2>4. Fees</h2>
          <p>
            Brands are billed a clearing fee for each post on which a creator accepts terms and delivers a valid
            authorization, and a recurring rights-monitoring subscription fee based on the number of
            authorizations under active monitoring. Creators are not charged by Boostwire. Current fee schedules
            are illustrative on the pricing page and are set commercially, not by these terms.
          </p>

          <h2>5. Creator consent and revocation</h2>
          <p>
            A creator&rsquo;s authorization is a limited, revocable grant scoped to the advertiser, ad account, flight
            dates, geos, spend cap, and other terms stated in the accepted clearing request. Creators retain the
            right to revoke an authorization through the relevant platform&rsquo;s own controls at any time. Revocation
            does not retroactively affect fees already earned for the period the authorization was active.
          </p>

          <h2>6. Divergence and monitoring limits</h2>
          <p>
            Boostwire monitors for divergence between the licence window, the authorization window, and the
            flight window and alerts both parties when a divergence is detected. Boostwire has no ability to
            pause, cancel, or otherwise control a live ad on any platform. Responsibility for acting on an alert
            &mdash; including pausing spend or renewing a licence &mdash; rests with the brand&rsquo;s ad account
            administrators.
          </p>

          <h2>7. Disclaimers</h2>
          <p>
            Boostwire is provided on an as-is basis. Because Boostwire has no platform integration, all
            platform-side facts are second-hand reports graded for evidence quality, not independently verified
            observations. Boostwire disclaims any warranty that a given authorization, licence, or flight status
            is accurate at any given moment beyond the grade and timestamp shown.
          </p>

          <h2>8. Governing terms</h2>
          <p>
            This specimen does not specify a governing jurisdiction, dispute resolution process, or liability
            cap, all of which would be negotiated and stated explicitly in a real agreement. Do not treat the
            absence of those terms here as their absence in practice.
          </p>
        </Prose>
      </Container>
    </section>
  );
}
