import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Prose } from "@/components/ui/Prose";
import { Callout } from "@/components/ui/Callout";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "Specimen privacy policy for the Boostwire demo. Not legal advice, not currently in force.",
};

export default function PrivacyPage() {
  return (
    <section className="py-16 sm:py-20">
      <Container narrow>
        <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Privacy policy</h1>
        <p className="mt-3 text-sm text-fg-subtle">Specimen document. Last drafted September 4, 2026.</p>

        <Callout tone="warning" className="mt-8" title="Specimen document">
          This page is a demonstration template for a synthetic product. It describes how a real Boostwire
          privacy policy would be structured, not an operative policy currently protecting anyone&rsquo;s data.
        </Callout>

        <Prose className="mt-10">
          <h2>1. What this covers</h2>
          <p>
            This policy would describe how Boostwire handles information collected from brand-side users
            (media buyers, legal reviewers) and creator-side users (the people generating platform
            authorizations) in the course of clearing and monitoring ad rights.
          </p>

          <h2>2. Information collected</h2>
          <p>In a real deployment, Boostwire would collect categories such as:</p>
          <ul>
            <li>Contact and account details for brand and creator users.</li>
            <li>Terms proposed and accepted in a clearing request &mdash; advertiser, product, ad account IDs, flight dates, geos, spend caps, and similar deal terms.</li>
            <li>Self-reported status updates from both sides used to grade evidence (creator-declared and buyer-observed facts).</li>
            <li>Timestamps associated with every attestation, since freshness is core to how evidence is graded.</li>
          </ul>

          <h2>3. What Boostwire does not collect</h2>
          <p>
            Because Boostwire has no direct integration with TikTok, Meta, or Google, it does not collect
            platform login credentials, ad account access tokens, or any data pulled directly from those
            platforms' APIs. Every platform-side fact in the product originates from something a brand or
            creator user typed in, not from a scraped or synced data source.
          </p>

          <h2>4. How information is used</h2>
          <p>
            Information would be used to generate ranked post lists, route clearing requests, produce
            evidence-graded status for each authorization, and alert both parties when the licence,
            authorization, and flight windows diverge. It would not be sold to third parties or used to train
            models on individual creators' content without separate, explicit consent.
          </p>

          <h2>5. Retention</h2>
          <p>
            Terms and attestations tied to a specific authorization would be retained for the life of that
            authorization plus a reasonable record-keeping period afterward, since a specimen licence record is
            part of what Boostwire delivers as evidence of what was agreed.
          </p>

          <h2>6. Creator controls</h2>
          <p>
            Creators would be able to request a copy of the terms and attestations tied to their own
            authorizations, and to request deletion of account information not otherwise required for active or
            recently expired agreements.
          </p>

          <h2>7. Contact</h2>
          <p>
            A production policy would name a specific contact channel here. This specimen intentionally leaves
            that placeholder unfilled.
          </p>
        </Prose>
      </Container>
    </section>
  );
}
