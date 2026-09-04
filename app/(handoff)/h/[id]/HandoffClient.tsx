"use client";

import { useState } from "react";
import { KeyRound, ShieldCheck, ShieldAlert, Copy, Check, Upload, UserRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";

export interface DestinationMemberOption {
  userId: string;
  email: string;
  displayName: string;
}

// ---------------------------------------------------------------------------
// Sign-in gate — shown when there is no session at all.
//
// NOT a general sign-in form: it can only mint a link for one of the destination's own already-
// enrolled members, listed here by the server (`loadDestinationMembers`), never for an arbitrary
// typed email. See app/(handoff)/h/[id]/login/route.ts for why.
// ---------------------------------------------------------------------------
export function SignInGate({ handoffId, members }: { handoffId: string; members: DestinationMemberOption[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [demoLink, setDemoLink] = useState<string | null>(null);

  async function chooseIdentity(userId: string) {
    setSelected(userId);
    setStage("sending");
    setMessage(null);
    try {
      const res = await fetch(`/h/${handoffId}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStage("error");
        setMessage(data.error ?? "That didn't work.");
        return;
      }
      setStage("sent");
      setDemoLink(data.demoLink ?? null);
      setMessage(data.note ?? null);
    } catch {
      setStage("error");
      setMessage("Boostwire could not reach its database. Try again shortly.");
    }
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Sign in to view this handoff</CardTitle>
        <p className="mt-1.5 text-sm leading-6 text-fg-muted">
          This page is authenticated and bound to one advertiser destination — forwarding this URL to someone
          not enrolled on it grants them nothing.
        </p>
      </CardHeader>
      <CardContent>
        {members.length === 0 ? (
          <Callout tone="warning" title="No members enrolled">
            Nobody is enrolled on this handoff&apos;s destination yet. Ask your Boostwire desk contact to add
            you as a destination member first.
          </Callout>
        ) : (
          <>
            <p className="mb-3 rounded-control border border-warning/40 bg-warning-soft px-3 py-2 text-xs leading-5 text-fg">
              <strong className="font-semibold">Demo identity switcher.</strong> This stands in for an emailed
              sign-in link. It only works for identities already enrolled on this destination, and only inside
              the demo tenant — it is not a general sign-in mechanism.
            </p>
            <div className="flex flex-col gap-2">
              {members.map((m) => (
                <Button
                  key={m.userId}
                  type="button"
                  variant="secondary"
                  className="justify-start"
                  disabled={stage === "sending"}
                  onClick={() => void chooseIdentity(m.userId)}
                >
                  <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex flex-col items-start">
                    <span>{m.displayName}</span>
                    <span className="text-xs font-normal text-fg-subtle">{m.email}</span>
                  </span>
                  {stage === "sending" && selected === m.userId ? <span className="ml-auto text-xs">Sending…</span> : null}
                </Button>
              ))}
            </div>
          </>
        )}

        {stage === "error" && message ? (
          <Callout tone="danger" className="mt-4" title="Couldn't sign you in">
            {message}
          </Callout>
        ) : null}

        {stage === "sent" ? (
          <Callout tone="info" className="mt-4" title="Sign-in link ready">
            <p>{message}</p>
            {demoLink ? (
              <a href={demoLink} className="mt-2 inline-block break-all font-mono text-xs text-accent underline">
                {demoLink}
              </a>
            ) : null}
          </Callout>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Licence acceptance
// ---------------------------------------------------------------------------
export function AcceptLicenceButton({ handoffId }: { handoffId: string }) {
  const [name, setName] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    setError(null);
    try {
      const res = await fetch(`/h/${handoffId}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ typedName: name }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setState("error");
        setError(data.error ?? "Could not record acceptance.");
        return;
      }
      setState("done");
    } catch {
      setState("error");
      setError("Boostwire could not reach its database. Try again shortly.");
    }
  }

  if (state === "done") {
    return (
      <Callout tone="success" title="Licence accepted">
        Refresh to see this reflected in the evidence panel below.
      </Callout>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input
        type="text"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Type your full legal name to accept"
        className="h-10 min-w-0 flex-1 rounded-control border border-border-strong bg-bg px-3 text-sm text-fg outline-none focus-visible:border-accent"
      />
      <Button type="submit" variant="secondary" disabled={state === "saving" || name.trim().length < 2}>
        {state === "saving" ? "Recording…" : "Accept on behalf of the destination"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Step-up + reveal
// ---------------------------------------------------------------------------
export function StepUpReveal({ handoffId, stepUpFresh }: { handoffId: string; stepUpFresh: boolean }) {
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<"needs-step-up" | "ready" | "revealing" | "revealed" | "error">(
    stepUpFresh ? "ready" : "needs-step-up",
  );
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ credential: string; watermark: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function submitStepUp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch(`/h/${handoffId}/step-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error ?? "That password did not match.");
        return;
      }
      setPassword("");
      setPhase("ready");
    } catch {
      setError("Boostwire could not reach its database. Try again shortly.");
    }
  }

  async function doReveal() {
    setPhase("revealing");
    setError(null);
    try {
      const res = await fetch(`/h/${handoffId}/reveal`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.allowed) {
        setPhase(data.denial === "step_up_required" ? "needs-step-up" : "error");
        setError(data.error ?? "This authorization could not be revealed.");
        return;
      }
      setReveal({ credential: data.credential, watermark: data.watermark });
      setPhase("revealed");
    } catch {
      setPhase("error");
      setError("Boostwire could not complete this reveal. Nothing was released.");
    }
  }

  async function copy() {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(reveal.credential);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be denied by the browser; the value is still selectable on screen.
    }
  }

  if (phase === "revealed" && reveal) {
    return (
      <Card className="border-accent/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" /> Authorization revealed
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-control border border-border-strong bg-bg-sunken p-4">
            <p className="select-all break-all font-mono text-sm text-fg">{reveal.credential}</p>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          <p className="text-xs leading-5 text-fg-subtle">Watermark: {reveal.watermark}</p>
          <Callout tone="warning" title="This cannot be clawed back">
            Once revealed, Boostwire cannot un-reveal this code — it may already be visible on your screen to
            anyone nearby, and the watermark above deters sharing but does not prevent a screenshot. Real
            containment, if this needs to be pulled back, means expiring or revoking it on the platform and
            deleting every ad that consumes it — not anything Boostwire can do to this page.
          </Callout>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-accent" aria-hidden="true" /> Reveal authorization
        </CardTitle>
        <p className="mt-1.5 text-sm leading-6 text-fg-muted">
          Revealing requires re-entering your password, even though you are already signed in — this
          authorizes one reveal, not a new session, and expires after a few minutes.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {phase === "needs-step-up" ? (
          <form onSubmit={submitStepUp} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Confirm your password"
              className="h-10 min-w-0 flex-1 rounded-control border border-border-strong bg-bg px-3 text-sm text-fg outline-none focus-visible:border-accent"
            />
            <Button type="submit" variant="secondary">
              Confirm identity
            </Button>
          </form>
        ) : (
          <Button type="button" onClick={() => void doReveal()} disabled={phase === "revealing"}>
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {phase === "revealing" ? "Revealing…" : "Reveal authorization"}
          </Button>
        )}
        {error ? <p className="text-xs text-danger">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Import verification
// ---------------------------------------------------------------------------
export function ImportVerificationForm({ handoffId, defaultObservedAt }: { handoffId: string; defaultObservedAt: string }) {
  const [isLive, setIsLive] = useState<"true" | "false">("true");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [observedAt, setObservedAt] = useState(defaultObservedAt);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    setError(null);
    try {
      const form = new FormData();
      form.set("isLive", isLive);
      form.set("windowStart", windowStart);
      form.set("windowEnd", windowEnd);
      form.set("observedAt", observedAt);
      if (file) form.set("evidence", file);

      const res = await fetch(`/h/${handoffId}/attest`, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setState("error");
        setError(data.error ?? "Could not record your attestation.");
        return;
      }
      setState("done");
    } catch {
      setState("error");
      setError("Boostwire could not reach its database. Try again shortly.");
    }
  }

  if (state === "done") {
    return (
      <Callout tone="success" title="Attestation recorded">
        Thanks — refresh to see this reflected against the creator’s attestation below. Boostwire only marks a
        claim corroborated once both sides agree AND both are still fresh.
      </Callout>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-fg">Is this post live as a running ad in your named account?</legend>
        <div className="flex gap-4 text-sm text-fg-muted">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="isLive" checked={isLive === "true"} onChange={() => setIsLive("true")} />
            Yes, it&apos;s live
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="isLive" checked={isLive === "false"} onChange={() => setIsLive("false")} />
            Not yet / no longer
          </label>
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg">Window start you see on the platform</span>
          <input
            type="date"
            required
            value={windowStart}
            onChange={(e) => setWindowStart(e.target.value)}
            className="h-10 rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg">Window end you see on the platform</span>
          <input
            type="date"
            required
            value={windowEnd}
            onChange={(e) => setWindowEnd(e.target.value)}
            className="h-10 rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">When did you observe this?</span>
        <input
          type="datetime-local"
          required
          value={observedAt}
          onChange={(e) => setObservedAt(e.target.value)}
          className="h-10 max-w-xs rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
        />
        <span className="text-xs text-fg-subtle">
          Freshness is measured from this moment, not from when you click submit.
        </span>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Evidence (optional)</span>
        <span className="inline-flex items-center gap-2 text-xs text-fg-subtle">
          <Upload className="h-3.5 w-3.5" aria-hidden="true" /> A screenshot or Ads Manager export helps, but isn&apos;t required.
        </span>
        <input
          type="file"
          accept="image/*,.csv,.pdf"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm text-fg-muted"
        />
      </label>

      <Button type="submit" disabled={state === "saving"}>
        {state === "saving" ? "Recording…" : "Submit attestation"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}
