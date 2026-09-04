import type { Metadata } from "next";
import { format } from "date-fns";
import { AlertOctagon, Download, ShieldOff, TriangleAlert } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Callout } from "@/components/ui/Callout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EvidenceBadge } from "@/components/ui/EvidenceBadge";
import { getSql } from "@/lib/db";
import { getSession, isStepUpFresh } from "@/lib/session";
import { authorizeReveal, isDestinationMember, DENIAL_MESSAGE, type RevealDenial } from "@/lib/auth";
import { SEVERITY_META, type Severity } from "@/lib/contract/incident";
import { assess, presentationLabel, type ClaimKey } from "@/lib/contract/attestation";
import { getDemoNow } from "@/lib/clock-server";
import {
  loadHandoff,
  loadBlockingIncidentSeverities,
  loadLicenceAcceptance,
  loadAttestationsForSubject,
  loadDestinationMembers,
} from "@/lib/handoff-data";
import { loadCoverageForHandoff, assessReleaseCoverage } from "@/lib/handoff-coverage";
import { SignInGate, AcceptLicenceButton, StepUpReveal, ImportVerificationForm } from "./HandoffClient";

export const metadata: Metadata = {
  title: "Buyer handoff",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

function formatUsd(n: number | null): string {
  if (n === null) return "—";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

const CLAIMS: { key: ClaimKey; label: string }[] = [
  { key: "authorization.window_start", label: "Authorization window — start" },
  { key: "authorization.window_end", label: "Authorization window — end" },
  { key: "flight.is_delivering", label: "Currently delivering" },
];

export default async function HandoffPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  let dbUnavailable = false;
  let handoff: Awaited<ReturnType<typeof loadHandoff>> = null;
  let record: Awaited<ReturnType<typeof getSession>> = null;
  let isMember = false;
  let licenceAcceptedByBothParties = false;
  let blockingIncidentSeverities: string[] = [];
  let assessments: ReturnType<typeof assess>[] = [];
  let members: { userId: string; email: string; displayName: string }[] = [];
  let coverageBlock: { explain: string } | null = null;

  try {
    const sql = getSql();
    record = await getSession(sql);
    handoff = await loadHandoff(sql, id);
    if (handoff && !handoff.destinationMismatch) {
      isMember = record ? await isDestinationMember(sql, record.session.userId, handoff.destinationId) : false;
      licenceAcceptedByBothParties = await loadLicenceAcceptance(sql, handoff.licenseTermVersionId);
      blockingIncidentSeverities = await loadBlockingIncidentSeverities(sql, handoff.tenantId, {
        licensedAssetId: handoff.licensedAssetId,
        authorizationId: handoff.authorizationId,
        destinationId: handoff.destinationId,
      });
      if (!record) {
        members = await loadDestinationMembers(sql, handoff.tenantId, handoff.destinationId);
      }
      if (handoff.authorizationId) {
        const demoNow = await getDemoNow(sql, handoff.tenantId);
        const attestations = await loadAttestationsForSubject(sql, handoff.tenantId, handoff.authorizationId);
        assessments = CLAIMS.map((c) => assess(c.key, attestations, demoNow));

        const coverage = await loadCoverageForHandoff(sql, handoff, demoNow);
        if (coverage) {
          const decision = assessReleaseCoverage(coverage);
          if (!decision.allowed) {
            coverageBlock = {
              explain: decision.blockingEdge?.explain ?? "The licence chain for this asset is not currently provable.",
            };
          }
        }
      }
    }
  } catch {
    dbUnavailable = true;
  }

  if (dbUnavailable) {
    return (
      <Container className="py-16">
        <Callout tone="warning" title="Not connected">
          Boostwire can&apos;t reach its database right now, so this handoff can&apos;t be shown. Nothing was
          lost — reload in a moment.
        </Callout>
      </Container>
    );
  }

  if (!handoff) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <ShieldOff className="mx-auto h-10 w-10 text-fg-subtle" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">This handoff doesn&apos;t exist</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            Check the link your desk contact sent, or ask them to resend it.
          </p>
        </div>
      </Container>
    );
  }

  // ---- Data-integrity refusal: never pick a side. See lib/handoff-data.ts#HandoffView. ----------
  if (handoff.destinationMismatch) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <TriangleAlert className="mx-auto h-10 w-10 text-danger" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">This handoff has a data-integrity problem</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            Its destination does not match its licence term&apos;s destination. Nothing can be shown or
            released until this is corrected — contact your Boostwire desk contact.
          </p>
        </div>
      </Container>
    );
  }

  const decision = authorizeReveal({
    session: record?.session ?? null,
    destinationId: handoff.destinationId,
    licenceAcceptedByBothParties,
    stepUpVerifiedAt: record?.stepUpVerifiedAt ?? null,
    blockingIncidentSeverities,
    isMember,
    handoffState: handoff.state,
    authorizationRevokedAt: handoff.platformRevokedAt,
  });

  // ---- No session at all: show only the sign-in gate. -------------------
  if (!record) {
    return (
      <Container className="py-16">
        <SectionHeading
          as="h1"
          align="center"
          eyebrow="Buyer handoff"
          title="Sign in to continue"
          className="mx-auto mb-8"
        />
        {error ? (
          <Callout tone="danger" className="mx-auto mb-6 max-w-md" title="Sign-in link problem">
            {error === "invalid_link"
              ? "That sign-in link has already been used or has expired. Request a fresh one below."
              : error === "missing_token"
                ? "That link was missing its token. Request a fresh one below."
                : "Boostwire could not sign you in. Try again below."}
          </Callout>
        ) : null}
        <SignInGate handoffId={id} members={members} />
      </Container>
    );
  }

  // ---- Signed in but not an enrolled destination member. -----------------
  if (!isMember) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-lg text-center">
          <ShieldOff className="mx-auto h-10 w-10 text-danger" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-fg">You don&apos;t have access to this destination</h1>
          <p className="mt-2 text-sm leading-6 text-fg-muted">{DENIAL_MESSAGE.not_destination_member}</p>
          <p className="mt-4 text-xs text-fg-subtle">
            This handoff is bound to {handoff.destinationLegalEntity}. Ask whoever owns that destination to add
            {" "}
            {record.email} as a member.
          </p>
        </div>
      </Container>
    );
  }

  const blockingSeverity = blockingIncidentSeverities.includes("SEV_0")
    ? "SEV_0"
    : blockingIncidentSeverities.includes("SEV_1")
      ? "SEV_1"
      : null;

  return (
    <Container className="py-12 sm:py-16">
      <SectionHeading
        as="h1"
        eyebrow={handoff.destinationLegalEntity}
        title={`${handoff.creatorHandle} — ${handoff.platform}`}
        description={handoff.caption || undefined}
      />

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {blockingSeverity ? (
            <Callout tone="danger" title={`${SEVERITY_META[blockingSeverity as Severity].label}: open rights incident`}>
              {SEVERITY_META[blockingSeverity as Severity].gate}. Credential release is frozen on this deal until
              it is resolved.
            </Callout>
          ) : null}

          {coverageBlock ? (
            <Callout tone="danger" title="Rights-coverage engine: not currently releasable">
              {coverageBlock.explain}
            </Callout>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Licence terms</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Price</dt>
                  <dd className="mt-1 font-mono text-fg">{formatUsd(handoff.priceUsd)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Ad account(s)</dt>
                  <dd className="mt-1 font-mono text-fg">{handoff.adAccountIds.join(", ") || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Window start</dt>
                  <dd className="mt-1 text-fg">{handoff.windowStart ?? "Not yet drafted"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Window end</dt>
                  <dd className="mt-1 text-fg">{handoff.windowEnd ?? "Not yet drafted"}</dd>
                </div>
              </dl>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <Badge tone={handoff.creatorAccepted ? "success" : "outline"}>
                  Creator {handoff.creatorAccepted ? "accepted" : "has not accepted"}
                </Badge>
                <Badge tone={handoff.buyerAccepted ? "success" : "outline"}>
                  Buyer {handoff.buyerAccepted ? "accepted" : "has not accepted"}
                </Badge>
                {handoff.creatorAccepted &&
                handoff.buyerAccepted &&
                handoff.acceptanceHashCreator &&
                handoff.acceptanceHashBuyer &&
                handoff.acceptanceHashCreator !== handoff.acceptanceHashBuyer ? (
                  <Badge tone="danger">Accepted DIFFERENT terms — mismatch</Badge>
                ) : null}
              </div>
              {!handoff.buyerAccepted && handoff.licenseTermVersionId ? (
                <div className="mt-4">
                  <AcceptLicenceButton handoffId={id} />
                </div>
              ) : null}
              {!handoff.licenseTermVersionId ? (
                <p className="mt-4 text-xs text-fg-subtle">
                  Licence terms have not been drafted yet, so there is nothing to accept.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>What both sides say</CardTitle>
              <p className="mt-1.5 text-sm leading-6 text-fg-muted">
                The creator and the buyer each attest to these facts independently. Boostwire diffs them —
                nothing here renders green unless both sides agree AND both attestations are still fresh.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {handoff.authorizationId ? (
                CLAIMS.map((c, i) => {
                  const a = assessments[i];
                  const grade = presentationLabel(a);
                  const observer =
                    a.creator && a.buyer ? "creator + buyer" : a.creator ? "creator" : a.buyer ? "buyer" : undefined;
                  const observedAt = a.creator?.attestation.observedAt ?? a.buyer?.attestation.observedAt;
                  return (
                    <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 last:border-0 last:pb-0">
                      <span className="text-sm font-medium text-fg">{c.label}</span>
                      <EvidenceBadge grade={grade} observer={observer} observedAt={observedAt} />
                    </div>
                  );
                })
              ) : (
                <p className="text-sm text-fg-muted">
                  No authorization has been submitted yet — the creator provides it from their portal.
                </p>
              )}
            </CardContent>
          </Card>

          {handoff.authorizationId ? (
            <Card>
              <CardHeader>
                <CardTitle>Confirm import &amp; attest what you see</CardTitle>
                <p className="mt-1.5 text-sm leading-6 text-fg-muted">
                  Delivery isn&apos;t &ldquo;we handed you a code&rdquo; — it&apos;s this. Confirm the post is
                  live in {handoff.destinationLegalEntity}&apos;s named account and tell us the window dates you
                  actually see on the platform.
                </p>
              </CardHeader>
              <CardContent>
                <ImportVerificationForm handoffId={id} defaultObservedAt={new Date().toISOString().slice(0, 16)} />
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-6">
          {handoff.authorizationId ? (
            !decision.allowed || coverageBlock ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertOctagon className="h-4 w-4 text-warning" aria-hidden="true" /> Not revealable yet
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-6 text-fg-muted">
                    {!decision.allowed ? DENIAL_MESSAGE[decision.denial as RevealDenial] : coverageBlock?.explain}
                  </p>
                </CardContent>
              </Card>
            ) : (
              <StepUpReveal
                handoffId={id}
                stepUpFresh={isStepUpFresh(record.stepUpVerifiedAt, record.stepUpHandoffId, handoff.id)}
              />
            )
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Export</CardTitle>
              <p className="mt-1.5 text-sm leading-6 text-fg-muted">
                A launch manifest for your traffic/ops team — asset URL, ad account, authorization method,
                observed window, import status. It never contains the authorization code itself.
              </p>
            </CardHeader>
            <CardContent>
              <a
                href={`/h/${id}/export`}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-control border border-border-strong bg-bg-raised px-4 text-sm font-medium text-fg hover:bg-bg-sunken"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> Download launch manifest (CSV)
              </a>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Post</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="text-fg-muted">{handoff.creatorName}</p>
              <p className="text-fg-subtle">Posted {format(new Date(handoff.postedAt), "MMM d, yyyy")}</p>
              <a href={handoff.platformUrl} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">
                View original post
              </a>
            </CardContent>
          </Card>
        </div>
      </div>
    </Container>
  );
}
