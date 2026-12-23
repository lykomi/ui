import type { GraphEdge, GraphNode, GraphPayload } from "./model.ts";

export type Perspective = "all" | "connections" | "structure";
export type Direction = "both" | "incoming" | "outgoing";
export interface ExpansionFilter {
  perspective: Perspective;
  direction: Direction;
  relationshipType?: string;
  /** Optional compact read for finding routes, never for expansion previews. */
  pathProbe?: boolean;
}
/** Positive evidence for a visible node, independent of graph topology. */
export type ExpansionHint = { id: string; hints?: GraphNode["connectionHints"] };

export interface ExpansionSource {
  /** Check a small batch after the graph is visible. */
  hints?: (
    nodes: readonly GraphNode[],
    edges: readonly GraphEdge[],
    signal: AbortSignal,
  ) => Promise<ExpansionHint[]>;
  /** Continue a partial neighbourhood using the originating host's cursor. */
  loadMore?: (root: GraphNode, cursor: string, signal: AbortSignal) => Promise<GraphPayload>;
  addPage?: (page: GraphPayload, cursor: string) => boolean;
  lookup?: ConnectionLookup;
  /** A host may search beyond the visible drawing. For a first batch, set meta.morePaths to continue in the background. Null delegates to local discovery. */
  paths?: (
    from: GraphNode,
    to: GraphNode,
    signal: AbortSignal,
    phase?: "first" | "alternatives",
  ) => Promise<GraphPayload | null>;
  load: (
    node: GraphNode,
    filter: ExpansionFilter,
    signal?: AbortSignal,
  ) => Promise<GraphPayload | null>;
  add: (payload: GraphPayload) => unknown;
}

export const isStructure = (edge: Pick<GraphEdge, "type" | "emphasis">) =>
  edge.emphasis === "muted" || edge.type === "HAS_CHILD";

export function matchesEdge(edge: GraphEdge, anchor: string | undefined, filter: ExpansionFilter) {
  if (filter.perspective !== "all" && isStructure(edge) !== (filter.perspective === "structure"))
    return false;
  if (filter.relationshipType && edge.type !== filter.relationshipType) return false;
  if (filter.direction === "incoming") return edge.target === anchor;
  if (filter.direction === "outgoing") return edge.source === anchor;
  return true;
}

export function project(
  data: GraphPayload,
  entry: string | undefined,
  focus: string | undefined,
  filter: ExpansionFilter,
  relation: string,
) {
  if (!focus && filter.perspective === "all" && filter.direction === "both" && !relation)
    return data;
  const anchor = focus ?? entry;
  const edges = data.edges.filter((edge) => {
    if (focus && edge.source !== focus && edge.target !== focus) return false;
    if (relation && ((edge.type || "") === relation.slice(1)) === relation.startsWith("!"))
      return false;
    return matchesEdge(edge, anchor, filter);
  });
  const ids = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  return { ...data, edges, nodes: data.nodes.filter((n) => n.id === anchor || ids.has(n.id)) };
}

// Preview only direct, new edges. A shared neighbour can still add a new relationship.
export function expansionSlice(
  data: GraphPayload,
  base: GraphPayload,
  anchor: string,
  filter: ExpansionFilter,
  selected?: Set<string>,
) {
  const existing = new Set(base.edges.map((edge) => edge.id));
  const edges = data.edges.filter(
    (edge) =>
      !existing.has(edge.id) &&
      (edge.source === anchor || edge.target === anchor) &&
      matchesEdge(edge, anchor, filter) &&
      (!selected || selected.has(edge.id)),
  );
  const ids = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  return { ...data, edges, nodes: data.nodes.filter((node) => ids.has(node.id)) };
}

// A target stays bound to its originating host. Only its admitted graph
// neighbourhood can enter a drawing, never a search result itself.
export interface ConnectionTarget {
  label: string;
  detail?: string;
  location?: string;
  /** One admitted read from the lookup origin. Set meta.expanded to the
   * destination on success. Null delegates to neighbourhood discovery. */
  loadPath?: (signal: AbortSignal, deeper: boolean) => Promise<GraphPayload | null>;
  load: (signal: AbortSignal) => Promise<GraphPayload>;
}
export type ConnectionLookup = (
  origin: GraphNode,
  query: string,
  signal: AbortSignal,
) => Promise<ConnectionTarget[]>;
