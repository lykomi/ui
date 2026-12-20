import type { GraphLayout } from "./graph-canvas.tsx";
import { isStructure, type Direction, type Perspective } from "./exploration.ts";
import { primaryLabel, type GraphNode, type GraphPayload } from "./model.ts";

export interface GraphViewSettings {
  layout?: GraphLayout;
  hiddenLabels?: string[];
  perspective?: Perspective;
  direction?: Direction;
  relation?: string;
  accent?: string;
  trace?: { from: string; to?: string; cards?: boolean; overlay?: boolean; comparing?: boolean };
}

export type GraphWorkspaceResolver = (
  node: GraphNode,
) => { name: string; open?: () => void } | undefined;

// Never match by display text or guess between multiple blocks of one document.
export function viewKey(n: GraphNode) {
  const p = n.properties;
  const key = p?.sysKey;
  if (typeof key === "string" && key)
    return JSON.stringify(["key", p?.sourceWorkspaceId ?? "", key]);
  if (typeof p?.entityId === "string" && p.entityId) return JSON.stringify(["item", p.entityId]);
  return /^\d+:.*:\d+$/.test(n.id) ? undefined : JSON.stringify(["id", n.id]);
}

export function restoreView(data: GraphPayload, value?: GraphViewSettings) {
  const v = value ?? {};
  const types = new Set(data.nodes.map(primaryLabel));
  const labels = Array.isArray(v.hiddenLabels)
    ? [...new Set(v.hiddenLabels.filter((l) => types.has(l)))]
    : [];
  const find = (key?: string) => {
    if (!key || typeof key !== "string") return;
    const hits = data.nodes.filter((n) => viewKey(n) === key);
    return hits.length === 1 ? hits[0]?.id : undefined;
  };
  const from = find(v.trace?.from),
    to = find(v.trace?.to);
  const trace =
    from && (!v.trace?.to || (to && to !== from))
      ? { from, to, route: undefined as string | undefined }
      : undefined;
  const relation =
    typeof v.relation === "string" &&
    /^[#!]/.test(v.relation) &&
    data.edges.some((e) => (e.type ?? "") === v.relation?.slice(1))
      ? v.relation
      : "";
  const structure = data.edges.some(isStructure);
  const layout =
    v.layout && ["tree", "tree-lr", "radial", "force", "workspace"].includes(v.layout)
      ? v.layout
      : "force";
  return {
    layout:
      layout === "workspace" && new Set(data.nodes.map((n) => n.workspaceName)).size < 2
        ? ("force" as const)
        : layout,
    hiddenLabels: labels.length === types.size ? [] : labels,
    perspective:
      v.perspective &&
      ["all", "connections", "structure"].includes(v.perspective) &&
      (v.perspective !== "structure" || structure) &&
      (v.perspective !== "connections" || data.edges.some((e) => !isStructure(e)))
        ? v.perspective
        : undefined,
    direction:
      v.direction === "incoming" || v.direction === "outgoing" ? v.direction : ("both" as const),
    relation,
    accent: v.accent && types.has(v.accent) ? v.accent : "",
    trace,
    cards: !!trace?.to && v.trace?.cards === true,
    overlay: !!trace?.to && v.trace?.overlay === true,
    comparing: !!trace?.to && v.trace?.comparing === true,
  };
}
