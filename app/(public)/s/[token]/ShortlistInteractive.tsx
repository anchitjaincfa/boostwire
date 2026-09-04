"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import {
  ChevronDown,
  ExternalLink,
  Eye,
  Heart,
  MessageCircle,
  Repeat2,
  Bookmark,
  CircleCheck,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import type { ShortlistPost } from "@/lib/shortlist-data";

function formatCompact(n: number | null): string {
  if (n === null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function formatUsd(n: number | null): string {
  if (n === null) return "—";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function priceOf(post: ShortlistPost): { amount: number | null; label: string } {
  if (post.creatorAskUsd !== null) return { amount: post.creatorAskUsd, label: "Creator ask" };
  if (post.brandPriceUsd !== null) return { amount: post.brandPriceUsd, label: "Desk price" };
  if (post.licenseTermPriceUsd !== null) return { amount: post.licenseTermPriceUsd, label: "Drafted price" };
  return { amount: null, label: "Price pending" };
}

function termLabel(post: ShortlistPost): string {
  if (post.durationDays) return `${post.durationDays} days`;
  if (post.windowStart && post.windowEnd) {
    try {
      return `${format(new Date(post.windowStart), "MMM d")} – ${format(new Date(post.windowEnd), "MMM d, yyyy")}`;
    } catch {
      return "Term pending";
    }
  }
  return "Term pending";
}

async function logEvent(token: string, kind: "card_expanded" | "bundle_started", itemId?: string) {
  try {
    await fetch(`/s/${token}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, itemId: itemId ?? null }),
      keepalive: true,
    });
  } catch {
    // Best-effort — a dropped analytics beacon should never interrupt browsing.
  }
}

export function ShortlistInteractive({ token, posts }: { token: string; posts: ShortlistPost[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set(posts.map((p) => p.assetId)));
  const [requestStage, setRequestStage] = useState<"idle" | "review" | "sent">("idle");

  const selectedPosts = useMemo(() => posts.filter((p) => selected.has(p.assetId)), [posts, selected]);
  const total = useMemo(
    () => selectedPosts.reduce((sum, p) => sum + (priceOf(p).amount ?? 0), 0),
    [selectedPosts],
  );
  const totalKnown = selectedPosts.every((p) => priceOf(p).amount !== null);

  function toggleExpanded(assetId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) {
        next.delete(assetId);
      } else {
        next.add(assetId);
        void logEvent(token, "card_expanded", assetId);
      }
      return next;
    });
  }

  function toggleSelected(assetId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  }

  async function sendRequest() {
    await logEvent(token, "bundle_started");
    setRequestStage("sent");
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px] lg:items-start">
      <ul className="grid gap-4" aria-label="Shortlisted posts">
        {posts.map((post) => {
          const isOpen = expanded.has(post.assetId);
          const isChecked = selected.has(post.assetId);
          const price = priceOf(post);
          return (
            <li key={post.assetId}>
              <Card className={cn("transition-colors", isChecked && "border-accent/50")}>
                <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-1 gap-3">
                    <label className="mt-1 flex items-center">
                      <span className="sr-only">Include {post.creatorHandle} in bundle</span>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelected(post.assetId)}
                        className="h-4 w-4 rounded border-border-strong accent-[var(--accent)]"
                      />
                    </label>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-fg">{post.creatorHandle}</p>
                        <Badge tone="outline" className="capitalize">
                          {post.platform}
                        </Badge>
                        <span className="text-xs text-fg-subtle">
                          {formatCompact(post.followers)} followers
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-fg-muted">{post.creatorName}</p>
                      <p className="mt-2 line-clamp-2 text-sm leading-6 text-fg">{post.caption || "No caption on file."}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                    <span className="font-mono text-lg font-semibold text-fg">{formatUsd(price.amount)}</span>
                    <span className="text-xs text-fg-subtle">
                      {price.label} · {termLabel(post)}
                    </span>
                  </div>
                </CardHeader>

                <CardContent>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompact(post.views)} views
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Heart className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompact(post.likes)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompact(post.comments)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompact(post.shares)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Bookmark className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompact(post.saves)}
                    </span>
                    {post.metricObservedAt ? (
                      <span className="text-fg-subtle">as of {format(new Date(post.metricObservedAt), "MMM d, yyyy")}</span>
                    ) : (
                      <span className="text-fg-subtle">no metrics on file yet</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleExpanded(post.assetId)}
                    aria-expanded={isOpen}
                    className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
                  >
                    {isOpen ? "Hide details" : "View details"}
                    <ChevronDown className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")} aria-hidden="true" />
                  </button>

                  {isOpen ? (
                    <dl className="mt-4 grid gap-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Posted</dt>
                        <dd className="mt-1 text-fg">{format(new Date(post.postedAt), "MMM d, yyyy")}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Duration</dt>
                        <dd className="mt-1 text-fg">{post.durationS ? `${post.durationS}s` : "—"}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Original post</dt>
                        <dd className="mt-1">
                          <a
                            href={post.platformUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            View on {post.platform}
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </dd>
                      </div>
                    </dl>
                  ) : null}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>

      <div className="lg:sticky lg:top-24">
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold text-fg">Your bundle</h2>
            <p className="mt-1 text-sm text-fg-muted">
              {selectedPosts.length} of {posts.length} post{posts.length === 1 ? "" : "s"} selected.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-baseline justify-between border-t border-border pt-4">
              <span className="text-sm font-medium text-fg">Running total</span>
              <span className="font-mono text-xl font-semibold text-fg">
                {totalKnown ? formatUsd(total) : `${formatUsd(total)}+`}
              </span>
            </div>
            {!totalKnown ? (
              <p className="text-xs text-fg-subtle">
                One or more selected posts has no price on file yet — the total shown is a floor, not a final figure.
              </p>
            ) : null}

            {requestStage === "sent" ? (
              <Callout tone="success" title="Request logged">
                We&apos;ve recorded interest in {selectedPosts.length} post{selectedPosts.length === 1 ? "" : "s"}. A
                Boostwire desk contact will follow up to set up your advertiser destination and issue a handoff for
                each post you license — nothing is licensed and no code is issued from this page.
              </Callout>
            ) : requestStage === "review" ? (
              <div className="space-y-3">
                <ul className="max-h-48 space-y-1.5 overflow-y-auto text-sm text-fg-muted">
                  {selectedPosts.map((p) => (
                    <li key={p.assetId} className="flex items-center justify-between gap-2">
                      <span className="truncate">{p.creatorHandle}</span>
                      <span className="font-mono text-fg">{formatUsd(priceOf(p).amount)}</span>
                    </li>
                  ))}
                </ul>
                <Button
                  className="w-full"
                  disabled={selectedPosts.length === 0}
                  onClick={() => void sendRequest()}
                >
                  <CircleCheck className="h-4 w-4" aria-hidden="true" /> Confirm request
                </Button>
                <Button variant="ghost" className="w-full" onClick={() => setRequestStage("idle")}>
                  Back
                </Button>
              </div>
            ) : (
              <Button
                className="w-full"
                disabled={selectedPosts.length === 0}
                onClick={() => setRequestStage("review")}
              >
                Request these{selectedPosts.length > 0 ? ` (${selectedPosts.length})` : ""}
              </Button>
            )}

            <p className="text-xs leading-5 text-fg-subtle">
              This is a proposal, not a licence. Nothing here is a running ad, and this page never contains an ad
              account code — that only ever reaches a signed-in buyer after your destination is set up.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
