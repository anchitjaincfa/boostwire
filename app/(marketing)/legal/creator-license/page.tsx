import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Prose } from "@/components/ui/Prose";
import { Callout } from "@/components/ui/Callout";
import { DEMO_BRAND } from "@/lib/demo-data";

export const metadata: Metadata = {
  title: "Creator licence specimen",
  description: "Plain-English template licence for creator ad rights. Specimen only, not legal advice.",
};

export default function CreatorLicensePage() {
  return (
    <section className="py-16 sm:py-20">
      <Container narrow>
        <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-accent">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Creator licence specimen</h1>
        <p className="mt-3 text-sm text-fg-subtle">Template document. Last drafted September 4, 2026.</p>

        <Callout tone="danger" className="mt-8" title="This is a specimen, not a contract">
          This is a plain-English template showing the structure of a Boostwire clearing agreement. It uses a
          fictional brand ({DEMO_BRAND}) and fictional figures throughout. It is not legal advice, is not
          signed by anyone, and should not be used as an actual licence without review by your own counsel and
          replacement of every bracketed term with real, agreed terms.
        </Callout>

        <Prose className="mt-10">
          <h2>Advertising Rights Licence &mdash; Specimen</h2>
          <p>
            This licence is between <strong>[Creator legal name / account handle]</strong> (&ldquo;Creator&rdquo;)
            and <strong>{DEMO_BRAND}</strong> (&ldquo;Advertiser&rdquo;), cleared through Boostwire, for the use of
            one specific organic post as paid advertising.
          </p>

          <h3>1. What&rsquo;s being licensed</h3>
          <p>
            Creator grants Advertiser the right to run the post identified below as a paid advertisement, using
            the platform&rsquo;s native promotion mechanism (for example, TikTok Spark Ads), for the flight window
            stated below and no longer.
          </p>
          <ul>
            <li><strong>Post:</strong> [link to specific post]</li>
            <li><strong>Advertiser and product:</strong> {DEMO_BRAND}, [specific product/campaign name]</li>
            <li><strong>Permitted ad account(s):</strong> [ad account ID(s)]</li>
            <li><strong>Flight window:</strong> [start date] to [end date]</li>
            <li><strong>Permitted geos:</strong> [country/region list]</li>
            <li><strong>Maximum spend:</strong> [dollar figure]</li>
            <li><strong>Landing page:</strong> [URL]</li>
            <li><strong>Call to action:</strong> [e.g. “Shop now”]</li>
          </ul>

          <h3>2. What this licence does not grant</h3>
          <p>
            This licence does not transfer ownership of the underlying content, does not permit use outside the
            ad account(s) listed above, does not permit use beyond the flight window, and does not permit
            targeting outside the geos listed above without a new, separately accepted agreement.
          </p>

          <h3>3. Edits and cutdowns</h3>
          <p>
            <strong>Default: not permitted.</strong> Advertiser may only trim, caption, subtitle, or otherwise
            edit the post for use as an ad if this section is marked “Permitted” and the specific edits allowed
            are described here: [describe permitted edits, or state “Not permitted &mdash; must run unedited”].
          </p>

          <h3>4. Comment moderation</h3>
          <p>
            [State who may hide or delete comments on the promoted version of the post, and whether moderation
            decisions made on the ad version affect the Creator&rsquo;s original organic post. Default position:
            Creator retains sole moderation rights on their own post; Advertiser may hide comments only on the
            ad unit itself, not on the underlying organic post.]
          </p>

          <h3>5. TikTok privacy mechanic (platform-specific, non-negotiable)</h3>
          <p>
            If the licensed post is set to private at the time this licence is signed, Creator acknowledges that
            promoting it as a TikTok Spark Ad will make the post <strong>public</strong> for the duration of the
            promotion, and that TikTok does not allow the post to be switched back to private while the ad is
            running. This is a platform rule, not a term either party can waive or override.
          </p>

          <h3>6. Payment</h3>
          <p>
            Advertiser pays Creator <strong>[dollar figure]</strong> for the rights described above.
            <strong> Payment timing:</strong> [e.g. “within 5 business days of authorization delivery” or “on
            flight start date“]. Payment is due regardless of ad performance once the authorization has been
            delivered and validated.
          </p>

          <h3>7. Affiliate commission</h3>
          <p>
            [State whether any pre-existing affiliate or commission arrangement tied to the original organic
            post continues once the post is running as a paid ad. Default position: existing affiliate
            commission structures continue unchanged unless this section states otherwise.]
          </p>

          <h3>8. Cancellation</h3>
          <p>
            Creator may revoke the platform authorization underlying this licence at any time through the
            platform&rsquo;s own controls. Advertiser acknowledges that revocation may take time to halt delivery and
            agrees to pause spend on this ad promptly upon notice of revocation. [State whether any portion of
            payment is refundable or forfeited on early cancellation by either party.]
          </p>

          <h3>9. Term and expiry</h3>
          <p>
            This licence expires at the end of the flight window stated in Section 1 unless renewed by a new,
            separately accepted agreement before that date. Continued ad delivery past this date without a
            renewed licence is not authorized by Creator.
          </p>

          <h3>10. Records</h3>
          <p>
            Boostwire retains a timestamped record of the terms accepted here and any subsequent status
            attestations from either party, graded for evidence quality as described in Boostwire&rsquo;s terms of
            service.
          </p>

          <hr />

          <p className="text-sm">
            <strong>Creator signature / platform acceptance:</strong> [placeholder] &nbsp;|&nbsp;
            <strong>Advertiser signature:</strong> [placeholder] &nbsp;|&nbsp;
            <strong>Date:</strong> [placeholder]
          </p>
        </Prose>
      </Container>
    </section>
  );
}
