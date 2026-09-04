import { CheckCircle2, HelpCircle, XCircle } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { EdgeDetail } from "./EdgeDetail";
import { layoutGraph, NODE_W, NODE_H } from "@/lib/console/graph-layout";
import { NODE_KIND_LABEL, EDGE_STATE_META } from "@/lib/console/format";
import type { CoverageEdge, CoverageGraph, CoverageNode } from "@/lib/contract/coverage";

const EDGE_COLOR: Record<CoverageEdge["state"], string> = {
  satisfied: "var(--success)",
  unproven: "var(--warning)",
  broken: "var(--danger)",
};

/**
 * The coverage graph, THE hero artefact. Rendered as a deterministic, server-side inline SVG (no
 * chart library, no client JS) inside an `overflow-x:auto` wrapper so a wide diagram scrolls
 * within itself instead of the page body scrolling horizontally on mobile.
 *
 * Edges are coloured by state — satisfied / unproven / broken are three visually distinct
 * treatments (colour AND stroke style AND weight, not colour alone), and `unproven` never reads as
 * `broken`: it is dashed amber, not solid red. The precise failing edge is highlighted by its own
 * state styling rather than a generic page-level red banner. Every edge is independently
 * expandable via a native <details> below the diagram; clicking an edge in the SVG jumps to it.
 */
export function CoverageGraphView({
  graph,
  clauseLabels,
  asOfIso,
}: {
  graph: CoverageGraph;
  clauseLabels: Record<string, string>;
  asOfIso: string;
}) {
  const layout = layoutGraph(graph.nodes, graph.edges);

  return (
    <div className="flex flex-col gap-6">
      <VerdictCallout verdict={graph.verdict} asOfIso={asOfIso} subjectAdKey={graph.subjectAdKey} />
      <Legend />

      <div className="rounded-card border border-border bg-bg-raised p-4">
        <h2 className="mb-3 text-sm font-semibold text-fg">Coverage chain</h2>
        <div className="w-full overflow-x-auto">
          <svg
            role="img"
            aria-label={`Coverage graph for ${graph.subjectAdKey}. Verdict: ${graph.verdict}.`}
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={{ minWidth: layout.width, display: "block" }}
          >
            <defs>
              <marker id="bw-arrow-satisfied" markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
                <path d="M0,0 L8,4 L0,8 z" style={{ fill: "var(--success)" }} />
              </marker>
              <marker id="bw-arrow-unproven" markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
                <path d="M0,0 L8,4 L0,8 z" style={{ fill: "var(--warning)" }} />
              </marker>
              <marker id="bw-arrow-broken" markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
                <path d="M0,0 L8,4 L0,8 z" style={{ fill: "var(--danger)" }} />
              </marker>
            </defs>

            {layout.edges.map(({ edge, path }) =>
              path ? (
                <a key={edge.id} href={`#${edge.id}`} aria-label={`Jump to ${edge.predicate}: ${EDGE_STATE_META[edge.state].label}`}>
                  <path
                    d={path}
                    fill="none"
                    style={{ stroke: EDGE_COLOR[edge.state] }}
                    strokeWidth={edge.state === "broken" ? 3.5 : 2}
                    strokeDasharray={edge.state === "unproven" ? "7 5" : undefined}
                    strokeLinecap="round"
                    markerEnd={`url(#bw-arrow-${edge.state})`}
                    opacity={edge.state === "satisfied" ? 0.85 : 1}
                  />
                  {/* wider transparent hit target, easier to click/tap than the visible stroke */}
                  <path d={path} fill="none" stroke="transparent" strokeWidth={18} />
                </a>
              ) : null,
            )}

            {layout.nodes.map(({ node, x, y }) => (
              <GraphNode key={node.id} node={node} x={x} y={y} />
            ))}
          </svg>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-fg">
          Predicates <span className="font-mono text-fg-subtle">({graph.edges.length})</span>
        </h2>
        {graph.edges.length === 0 ? (
          <p className="text-sm text-fg-subtle">
            No predicates were evaluated for this ad — nothing applies at this instant.
          </p>
        ) : (
          graph.edges.map((edge) => (
            <EdgeDetail
              key={edge.id}
              edge={edge}
              clauseLabel={edge.sourceClauseId ? clauseLabels[edge.sourceClauseId] : undefined}
              defaultOpen={edge.state !== "satisfied"}
            />
          ))
        )}
      </div>
    </div>
  );
}

function GraphNode({ node, x, y }: { node: CoverageNode; x: number; y: number }) {
  const subtitle = nodeSubtitle(node);
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={NODE_W}
        height={NODE_H}
        rx={10}
        style={{ fill: "var(--bg-sunken)", stroke: "var(--border-strong)" }}
        strokeWidth={1}
      />
      <text x={x + 12} y={y + 20} fontSize={10} style={{ fill: "var(--fg-subtle)", fontFamily: "var(--font-mono)" }}>
        {NODE_KIND_LABEL[node.kind].toUpperCase()}
      </text>
      <text x={x + 12} y={y + 40} fontSize={13} fontWeight={600} style={{ fill: "var(--fg)" }}>
        {truncateSvgText(node.label, 27)}
      </text>
      {subtitle && (
        <text x={x + 12} y={y + 58} fontSize={10} style={{ fill: "var(--fg-subtle)" }}>
          {truncateSvgText(subtitle, 30)}
        </text>
      )}
    </g>
  );
}

function nodeSubtitle(node: CoverageNode): string {
  const d = node.detail as Record<string, unknown>;
  switch (node.kind) {
    case "license_term_version":
      return typeof d.window === "string" ? d.window : "";
    case "authorization":
      return typeof d.method === "string" ? `method: ${d.method}` : "";
    case "destination":
      return Array.isArray(d.adAccountIds) ? `accounts: ${(d.adAccountIds as string[]).join(", ")}` : "";
    case "compiled_control":
      return typeof d.clause === "string" ? `clause ${d.clause}` : "";
    case "observed_delivery_interval":
      return typeof d.status === "string" ? `status: ${d.status}` : "";
    default:
      return "";
  }
}

function truncateSvgText(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

function VerdictCallout({
  verdict,
  asOfIso,
  subjectAdKey,
}: {
  verdict: CoverageGraph["verdict"];
  asOfIso: string;
  subjectAdKey: string;
}) {
  const tone = verdict === "covered" ? "success" : verdict === "unprovable" ? "warning" : "danger";
  const Icon = verdict === "covered" ? CheckCircle2 : verdict === "unprovable" ? HelpCircle : XCircle;
  const copy: Record<CoverageGraph["verdict"], string> = {
    covered:
      "Every predicate in the chain is satisfied by fresh, corroborated evidence. This use is covered right now.",
    unprovable:
      "Nothing here is proven false, but at least one predicate is unproven — missing, stale, conflicting, or one-sided evidence. Boostwire cannot say this is covered, and that is a different thing from saying it is broken.",
    uncovered: "At least one predicate is proven false by fresh evidence. This use is NOT covered.",
  };
  return (
    <Callout tone={tone} title={`${verdict.toUpperCase()} — as of ${asOfIso.slice(0, 16).replace("T", " ")} UTC`}>
      <p className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{copy[verdict]}</span>
      </p>
      <p className="mt-2 font-mono text-xs text-fg-subtle">{subjectAdKey}</p>
    </Callout>
  );
}

function Legend() {
  const states: CoverageEdge["state"][] = ["satisfied", "unproven", "broken"];
  return (
    <dl className="grid gap-4 rounded-card border border-border bg-bg-sunken p-4 text-xs sm:grid-cols-3">
      {states.map((state) => (
        <div key={state} className="flex gap-2">
          <span
            aria-hidden="true"
            className="mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: EDGE_COLOR[state] }}
          />
          <div>
            <dt className="font-semibold text-fg">{EDGE_STATE_META[state].label}</dt>
            <dd className="text-fg-muted">{EDGE_STATE_META[state].description}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}
