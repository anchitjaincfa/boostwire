"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: "Unexpected response." }));
  return { ok: res.ok && data.ok, data };
}

// ---------------------------------------------------------------------------
// Counter
// ---------------------------------------------------------------------------
export function CounterForm({ token, suggestedUsd }: { token: string; suggestedUsd: number | null }) {
  const [amount, setAmount] = useState(suggestedUsd ? String(suggestedUsd) : "");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    const { ok, data } = await postJson(`/c/${token}/counter`, { counterAskUsd: Number(amount), note: note || undefined });
    if (!ok) {
      setState("error");
      setError(data.error ?? "Could not send your counter.");
      return;
    }
    setState("done");
  }

  if (state === "done") {
    return <Callout tone="info" title="Counter sent">Refresh to see the offer’s updated state.</Callout>;
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Your counter (USD)</span>
        <input
          type="number"
          min={1}
          step={1}
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="h-10 max-w-xs rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Note (optional)</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="rounded-control border border-border-strong bg-bg px-3 py-2 text-fg outline-none focus-visible:border-accent"
        />
      </label>
      <Button type="submit" variant="secondary" className="w-fit" disabled={state === "saving"}>
        {state === "saving" ? "Sending…" : "Send counter"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Accept
// ---------------------------------------------------------------------------
export function AcceptForm({ token }: { token: string }) {
  const [typedName, setTypedName] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    const { ok, data } = await postJson(`/c/${token}/accept`, { typedName, acknowledged: true });
    if (!ok) {
      setState("error");
      setError(data.error ?? "Could not record your acceptance.");
      return;
    }
    setState("done");
  }

  if (state === "done") {
    return (
      <Callout tone="success" title="Accepted">
        Refresh to submit your platform authorization next.
      </Callout>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="flex items-start gap-2 text-sm text-fg">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-border-strong"
          required
        />
        I have read every term above, including the TikTok rule that a private video becomes public once
        promoted and cannot be made private again while it is running.
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Type your full legal name to accept</span>
        <input
          type="text"
          required
          value={typedName}
          onChange={(e) => setTypedName(e.target.value)}
          className="h-10 max-w-sm rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
        />
      </label>
      <Button type="submit" disabled={state === "saving" || !acknowledged || typedName.trim().length < 2}>
        {state === "saving" ? "Recording…" : "Accept these terms"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Submit authorization (the code)
// ---------------------------------------------------------------------------
const METHODS = [
  { value: "spark_code", label: "Spark code" },
  { value: "video_request", label: "Video request (Ads Manager)" },
  { value: "account_level", label: "Account-level grant" },
  { value: "off_platform", label: "Off-platform / manual" },
  { value: "direct_sync", label: "Direct sync" },
] as const;

export function AuthorizationForm({ token }: { token: string }) {
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("spark_code");
  const [credential, setCredential] = useState("");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [grantedAt, setGrantedAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    const { ok, data } = await postJson(`/c/${token}/code`, { method, credential: credential || undefined, windowStart, windowEnd, grantedAt });
    if (!ok) {
      setState("error");
      setError(data.error ?? "Could not submit your authorization.");
      return;
    }
    setState("done");
    setCredential("");
  }

  if (state === "done") {
    return (
      <Callout tone="success" title="Authorization submitted">
        The buyer can now reveal this from their own handoff page, once your terms are corroborated and their
        step-up check passes. Refresh to see this reflected below.
      </Callout>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Method</span>
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value as typeof method)}
          className="h-10 max-w-xs rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
        >
          {METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </label>

      {method === "spark_code" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg">Spark code</span>
          <input
            type="text"
            value={credential}
            onChange={(e) => setCredential(e.target.value)}
            placeholder="Paste the code TikTok gave you"
            className="h-10 max-w-sm rounded-control border border-border-strong bg-bg px-3 font-mono text-sm text-fg outline-none focus-visible:border-accent"
          />
          <span className="text-xs text-fg-subtle">
            Stored, never shown back to you here — only a signed-in, step-up-verified buyer on the named
            destination can ever reveal it.
          </span>
        </label>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg">Window start you granted</span>
          <input
            type="date"
            required
            value={windowStart}
            onChange={(e) => setWindowStart(e.target.value)}
            className="h-10 rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg">Window end you granted</span>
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
        <span className="font-medium text-fg">When did you grant this?</span>
        <input
          type="datetime-local"
          required
          value={grantedAt}
          onChange={(e) => setGrantedAt(e.target.value)}
          className="h-10 max-w-xs rounded-control border border-border-strong bg-bg px-3 text-fg outline-none focus-visible:border-accent"
        />
      </label>

      <Button type="submit" disabled={state === "saving"}>
        {state === "saving" ? "Submitting…" : "Submit authorization"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Revoke request
// ---------------------------------------------------------------------------
export function RevokeForm({ token }: { token: string }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("saving");
    const { ok, data } = await postJson(`/c/${token}/revoke`, { note });
    if (!ok) {
      setState("error");
      setError(data.error ?? "Could not send your revocation request.");
      return;
    }
    setState("done");
  }

  if (state === "done") {
    return (
      <Callout tone="info" title="Revocation requested">
        Your desk contact has been notified. Boostwire cannot itself pull back a code that has already been
        revealed — real containment means expiring or revoking it on the platform and deleting every ad that
        consumes it.
      </Callout>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg">Why are you requesting revocation?</span>
        <textarea
          required
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="rounded-control border border-border-strong bg-bg px-3 py-2 text-fg outline-none focus-visible:border-accent"
        />
      </label>
      <Button type="submit" variant="outline" className="w-fit" disabled={state === "saving"}>
        {state === "saving" ? "Sending…" : "Request revocation"}
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}
