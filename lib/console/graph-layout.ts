import type { CoverageEdge, CoverageNode, CoverageNodeKind } from '@/lib/contract/coverage';

/**
 * Deterministic layout for the coverage-graph SVG. Pure function, no measurement, no client JS —
 * columns are assigned by node KIND (the chain reads left-to-right the way the engine documents
 * it: clause -> licence term -> authorization/destination/asset -> creative -> delivery), rows are
 * assigned by order of appearance within a column. Edges that point "backward" (e.g. authorization
 * validating against the licence term, or delivery proving stop back onto the term) are drawn as
 * arcs that dip below the diagram, so they read as distinct from the forward chain instead of
 * cutting back through unrelated nodes.
 */

const COLUMN: Record<CoverageNodeKind, number> = {
  clause: 0,
  license_term_version: 1,
  compiled_control: 1,
  authorization: 2,
  destination: 2,
  licensed_asset: 2,
  observed_creative_version: 3,
  observed_delivery_interval: 4,
};

export const NODE_W = 208;
export const NODE_H = 72;
const COL_GAP = 88;
const ROW_GAP = 24;
const PAD = 28;
const DIP_STEP = 22;

export interface LayoutNode {
  node: CoverageNode;
  x: number;
  y: number;
  cx: number;
  cy: number;
}

export interface LayoutEdge {
  edge: CoverageEdge;
  path: string;
  labelX: number;
  labelY: number;
  backward: boolean;
}

export interface Layout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export function layoutGraph(nodes: readonly CoverageNode[], edges: readonly CoverageEdge[]): Layout {
  const byColumn = new Map<number, CoverageNode[]>();
  for (const n of nodes) {
    const col = COLUMN[n.kind] ?? 1;
    const list = byColumn.get(col) ?? [];
    list.push(n);
    byColumn.set(col, list);
  }

  const positions = new Map<string, LayoutNode>();
  const columns = [...byColumn.keys()];
  const maxCol = columns.length > 0 ? Math.max(...columns) : 0;
  let maxRows = 1;
  for (const [col, list] of byColumn) {
    maxRows = Math.max(maxRows, list.length);
    list.forEach((n, row) => {
      const x = PAD + col * (NODE_W + COL_GAP);
      const y = PAD + row * (NODE_H + ROW_GAP);
      positions.set(n.id, { node: n, x, y, cx: x + NODE_W / 2, cy: y + NODE_H / 2 });
    });
  }

  const width = PAD * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP;
  const baseHeight = PAD * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP;

  const backwardCount = edges.filter((e) => {
    const from = positions.get(e.from);
    const to = positions.get(e.to);
    return from && to && to.x < from.x;
  }).length;

  const height = baseHeight + (backwardCount > 0 ? 40 + backwardCount * DIP_STEP : 0);

  let backwardIndex = 0;
  const layoutEdges: LayoutEdge[] = edges.map((edge) => {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) {
      return { edge, path: '', labelX: 0, labelY: 0, backward: false };
    }

    if (from.x === to.x) {
      const goingDown = from.cy < to.cy;
      const sY = goingDown ? from.y + NODE_H : from.y;
      const eY = goingDown ? to.y : to.y + NODE_H;
      return {
        edge,
        path: `M ${from.cx} ${sY} L ${to.cx} ${eY}`,
        labelX: from.cx,
        labelY: (sY + eY) / 2,
        backward: false,
      };
    }

    if (to.x < from.x) {
      const dip = height - 24 - backwardIndex * DIP_STEP;
      backwardIndex += 1;
      const sX = from.cx;
      const sY = from.y + NODE_H;
      const eX = to.cx;
      const eY = to.y + NODE_H;
      return {
        edge,
        path: `M ${sX} ${sY} C ${sX} ${dip}, ${eX} ${dip}, ${eX} ${eY}`,
        labelX: (sX + eX) / 2,
        labelY: dip,
        backward: true,
      };
    }

    const startX = from.x + NODE_W;
    const startY = from.cy;
    const endX = to.x;
    const endY = to.cy;
    const midX = (startX + endX) / 2;
    return {
      edge,
      path: `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`,
      labelX: midX,
      labelY: (startY + endY) / 2,
      backward: false,
    };
  });

  return { nodes: [...positions.values()], edges: layoutEdges, width, height };
}
