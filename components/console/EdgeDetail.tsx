import { cn } from "@/lib/cn";
import { EDGE_STATE_META, REASON_CODE_LABEL } from "@/lib/console/format";
import type { CoverageEdge, ReasonCode } from "@/lib/contract/coverage";

/**
 * The expandable detail for one coverage edge: explain, reasonCodes, claimKeys, evidenceRefs, and
 * the quoted source clause ("blocked by clause 4.2"). Uses a native <details>/<summary> — no
 * client JS needed to expand — with `id={edge.id}` so the SVG diagram can deep-link straight to it
 * (edge ids are stable: `${from}->${to}:${predicate}`).
 */
export function EdgeDetail({
  edge,
  clauseLabel,
  defaultOpen,
}: {
  edge: CoverageEdge;
  clauseLabel?: string;
  defaultOpen: boolean;
}) {
  const meta = EDGE_STATE_META[edge.state];

  return (
    <details id={edge.id} open={defaultOpen} className={cn("rounded-card border p-4 scroll-mt-20", borderFor(edge.state))}>
      <summary className="cursor-pointer list-none">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold", badgeFor(edge.state))}>
            {meta.label}
          </span>
          <span className="font-mono text-xs text-fg-subtle">{edge.predicate}</span>
        </div>
        <p className="mt-2 text-sm text-fg">{edge.explain}</p>
      </summary>

      <div className="mt-3 space-y-3 border-t border-border pt-3 text-xs">
        {edge.reasonCodes.length > 0 && (
          <div>
            <p className="font-semibold uppercase tracking-wide text-fg-subtle">Reason codes</p>
            <ul className="mt-1 space-y-0.5">
              {edge.reasonCodes.map((r) => (
                <li key={r} className="text-fg-muted">
                  {REASON_CODE_LABEL[r as ReasonCode] ?? r} <span className="font-mono text-fg-subtle">({r})</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {edge.claimKeys.length > 0 && (
          <div>
            <p className="font-semibold uppercase tracking-wide text-fg-subtle">Claim keys</p>
            <p className="mt-1 font-mono text-fg-muted">{edge.claimKeys.join(", ")}</p>
          </div>
        )}

        {edge.evidenceRefs.length > 0 && (
          <div>
            <p className="font-semibold uppercase tracking-wide text-fg-subtle">Evidence references</p>
            <ul className="mt-1 space-y-0.5">
              {edge.evidenceRefs.map((ref) => (
                <li key={ref} className="font-mono text-fg-muted">{ref}</li>
              ))}
            </ul>
          </div>
        )}

        {edge.sourceClauseId && (
          <div>
            <p className="font-semibold uppercase tracking-wide text-fg-subtle">Source clause</p>
            <p className="mt-1 leading-5 text-fg-muted">
              {clauseLabel ?? <span className="font-mono">{edge.sourceClauseId.slice(0, 16)}…</span>}
            </p>
          </div>
        )}

        <div className="font-mono text-[10px] text-fg-subtle">{edge.id}</div>
      </div>
    </details>
  );
}

function borderFor(state: CoverageEdge["state"]) {
  if (state === "broken") return "border-danger/50";
  if (state === "unproven") return "border-warning/50";
  return "border-success/40";
}
function badgeFor(state: CoverageEdge["state"]) {
  if (state === "broken") return "bg-danger text-bg";
  if (state === "unproven") return "bg-warning-soft text-warning";
  return "bg-success-soft text-success";
}
