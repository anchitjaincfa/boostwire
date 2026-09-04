import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { format } from "date-fns";
import { ShieldOff, Wallet, Ban } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Callout } from "@/components/ui/Callout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EvidenceBadge } from "@/components/ui/EvidenceBadge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { getSql } from "@/lib/db";
import { getSession } from "@/lib/session";
import { requireCreatorOffer, loadAttestationsForSubject } from "@/lib/creator-data";
import { assess, presentationLabel, type ClaimKey } from "@/lib/contract/attestation";
import { getDemoNow } from "@/lib/clock-server";
import { CounterForm, AcceptForm, AuthorizationForm, RevokeForm } from "./CreatorClient";

export const metadata: Metadata = {
  title: "Creator offer",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

function formatUsd(n: number | null): string {
  if (n === null) return "Not set";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

const CLAIMS: { key: ClaimKey; label: string }[] = [
  { key: "authorization.window_start", label: "Window start" },
  { key: "authorization.window_end", label: "Window end" },
];

export default async function CreatorOfferPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;

  let dbUnavailable = false;
  let context: Awaited<ReturnType<typeof requireCreatorOffer>> = null;
  let assessments: ReturnType<typeof assess>[] = [];

  try {
    const sql = getSql();
    const record = await getSession(sql);

    if (!record && !error) {
      redirect(`/c/${token}/enter`);
    }

    context = await requireCreatorOffer(sql, record?.session ?? null);

    if (!context && !error) {
      // A session exists (perhaps for a different offer) but this token hasn't been consumed yet
      // in this browser — try consuming it before giving up.
      redirect(`/c/${token}/enter`);
    }

    if (context?.offer.authorizationId) {
      const demoNow = await getDemoNow(sql, record!.session.tenantId);
      const attestations = await loadAttestationsForSubject(sql, record!.session.tenantId, context.offer.authorizationId);
      assessments = CLAIMS.map((c) => assess(c.key, attestations, demoNow));
    }
  } catch (err) {
    // `redirect()` (below) works by throwing a special Next.js control-flow error — it must
    // propagate, never be treated as a database failure.
    const digest = (err as { digest?: string } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) throw err;
    dbUnavailable = true;
  }

  if (dbUnavailable) {
    return (
      <Container className="py-16">
        <Callout tone="warning" title="Not connected">
          Boostwire can&apos;t reach its database right now, so this offer can&apos;t be shown. Nothing was
          lost — reload in a moment.
        </Callout>
      </Container>
    );
  }

  if (!context) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <ShieldOff className="mx-auto h-10 w-10 text-fg-subtle" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">This link isn&apos;t valid</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            {error === "invalid_link"
              ? "This offer link has already been used, or has expired. Ask your Boostwire contact for a fresh one — a used link never grants access again."
              : "The link may be mistyped or no longer active. Ask your Boostwire contact for a fresh one."}
          </p>
        </div>
      </Container>
    );
  }

  const { offer } = context;
  const price = offer.brandPriceUsd ?? offer.creatorAskUsd;

  return (
    <Container className="py-12 sm:py-16">
      <SectionHeading
        as="h1"
        eyebrow={offer.brandName}
        title={`Offer for ${offer.assetPlatform} post`}
        description={`From ${offer.briefName}. Review every term below before you counter, accept, or authorize anything.`}
      />

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>This offer</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Field label="Advertiser legal entity">{offer.brandLegalEntity}</Field>
                <Field label="Ad destination">{offer.destinationLegalEntity ?? "Not yet assigned"}</Field>
                <Field label="Flight duration">{offer.durationDays} days</Field>
                <Field label="Target geos">{offer.targetGeos.length ? offer.targetGeos.join(", ") : "Not specified"}</Field>
                <Field label="Maximum spend">{offer.spendCapPresent ? (offer.spendCapUsd === null ? "No cap" : formatUsd(offer.spendCapUsd)) : "Not yet set"}</Field>
                <Field label="Exclusivity">{offer.exclusivity === "none" ? "None" : offer.exclusivity}</Field>
                <Field label="Landing page">{offer.landingUrl ?? "Not specified"}</Field>
                <Field label="Call to action">{offer.cta ?? "Not specified"}</Field>
                <Field label="Permitted claims">{offer.permittedClaims.length ? offer.permittedClaims.join(", ") : "None specified beyond standard use"}</Field>
                <Field label="Creator ask / desk price">{formatUsd(offer.creatorAskUsd)} / {formatUsd(offer.brandPriceUsd)}</Field>
              </dl>

              <div className="mt-5 border-t border-border pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Edits permitted</p>
                {offer.edits ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge tone={offer.edits.cutdowns ? "success" : "outline"}>Cutdowns {offer.edits.cutdowns ? "allowed" : "not allowed"}</Badge>
                    <Badge tone={offer.edits.overlays ? "success" : "outline"}>Overlays {offer.edits.overlays ? "allowed" : "not allowed"}</Badge>
                    <Badge tone={offer.edits.dubs ? "success" : "outline"}>Dubs {offer.edits.dubs ? "allowed" : "not allowed"}</Badge>
                    <Badge tone={offer.edits.captionChange ? "success" : "outline"}>
                      Caption changes {offer.edits.captionChange ? "allowed" : "not allowed"}
                    </Badge>
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-fg-muted">Not yet specified for this offer.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>How Boostwire licensing works</CardTitle>
              <p className="mt-1.5 text-sm leading-6 text-fg-muted">Standard terms that apply to every Boostwire creator deal, not specific to this offer.</p>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3 text-sm leading-6 text-fg-muted">
                <li>
                  <strong className="text-fg">Comment moderation.</strong> You keep moderation rights on your own
                  post at all times; running it as an ad does not transfer or restrict your ability to hide or
                  delete comments.
                </li>
                <li>
                  <strong className="text-fg">Payment timing.</strong> Payout is held pending verification — it is
                  released once Boostwire has confirmed your authorization is live in the named account and within
                  the accepted window, not on acceptance alone.
                </li>
                <li>
                  <strong className="text-fg">Cancellation.</strong> Either side may withdraw before both parties
                  accept. After acceptance, the licence runs for its stated term; contact your Boostwire desk
                  contact directly for early termination.
                </li>
                <li>
                  <strong className="text-fg">Affiliate / product-link commission.</strong> If your post carries an
                  affiliate or product link, your commission on organic sales continues unchanged — this licence
                  does not touch your existing commission arrangement.
                </li>
                <li>
                  <strong className="text-fg">TikTok&apos;s public-video rule.</strong> A private video becomes
                  public once it is promoted as an ad, and TikTok does not allow it to be made private again while
                  promotion is active. This is a platform rule Boostwire cannot override.
                </li>
              </ul>
            </CardContent>
          </Card>

          {offer.authorizationId ? (
            <Card>
              <CardHeader>
                <CardTitle>What both sides say about the window</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {CLAIMS.map((c, i) => {
                  const a = assessments[i];
                  const grade = presentationLabel(a);
                  const observer = a.creator && a.buyer ? "creator + buyer" : a.creator ? "creator" : a.buyer ? "buyer" : undefined;
                  const observedAt = a.creator?.attestation.observedAt ?? a.buyer?.attestation.observedAt;
                  return (
                    <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 last:border-0 last:pb-0">
                      <span className="text-sm font-medium text-fg">{c.label}</span>
                      <EvidenceBadge grade={grade} observer={observer} observedAt={observedAt} />
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          {offer.events.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>History</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <THead>
                    <TR>
                      <TH>When</TH>
                      <TH>Event</TH>
                      <TH>Amount</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {offer.events.map((e, i) => (
                      <TR key={i}>
                        <TD>{format(new Date(e.at), "MMM d, yyyy p")}</TD>
                        <TD className="capitalize">{e.kind.replaceAll("_", " ")}</TD>
                        <TD>{e.amountUsd !== null ? formatUsd(e.amountUsd) : "—"}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Badge tone={offer.offerState === "accepted" ? "success" : "outline"} className="capitalize">
                {offer.offerState.replaceAll("_", " ")}
              </Badge>
              <p className="text-sm text-fg-muted">{price !== null ? formatUsd(price) : "Price pending"}</p>
            </CardContent>
          </Card>

          {["sent", "countered"].includes(offer.offerState) ? (
            <Card>
              <CardHeader>
                <CardTitle>Counter</CardTitle>
              </CardHeader>
              <CardContent>
                <CounterForm token={token} suggestedUsd={offer.creatorAskUsd} />
              </CardContent>
            </Card>
          ) : null}

          {["sent", "countered"].includes(offer.offerState) ? (
            <Card>
              <CardHeader>
                <CardTitle>Accept</CardTitle>
              </CardHeader>
              <CardContent>
                <AcceptForm token={token} />
              </CardContent>
            </Card>
          ) : null}

          {offer.offerState === "accepted" && !offer.authorizationId ? (
            <Card>
              <CardHeader>
                <CardTitle>Submit your authorization</CardTitle>
              </CardHeader>
              <CardContent>
                <AuthorizationForm token={token} />
              </CardContent>
            </Card>
          ) : null}

          {offer.authorizationId ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-accent" aria-hidden="true" /> Payout
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {offer.payout ? (
                    <div className="space-y-1 text-sm">
                      <p className="font-mono text-fg">{formatUsd(offer.payout.amountUsd)}</p>
                      <p className="capitalize text-fg-muted">{offer.payout.state.replaceAll("_", " ")}</p>
                      {offer.payout.taxReviewRequired ? (
                        <p className="text-xs text-warning">Tax documentation review is required before this pays out.</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-fg-muted">No payout has been created yet.</p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Ban className="h-4 w-4 text-danger" aria-hidden="true" /> Request revocation
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <RevokeForm token={token} />
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      </div>
    </Container>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">{label}</dt>
      <dd className="mt-1 text-sm text-fg">{children}</dd>
    </div>
  );
}
