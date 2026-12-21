import type { GraphPayload } from "./model.ts";

// Only evidence already returned by the initial read or a preview. Never probe nodes on hover.
export function moreNeighbours(base: GraphPayload, preview?: GraphPayload) {
  const known = new Set(base.nodes.map((n) => n.id));
  const more = new Set(base.nodes.filter((n) => n.hasMoreConnections === true).map((n) => n.id));
  for (const { source, target } of preview?.edges ?? []) {
    if (known.has(source) !== known.has(target)) more.add(known.has(source) ? source : target);
  }
  return more;
}

import { relationshipName } from "./model.ts";

export function expansionSummaries(base: GraphPayload, preview?: GraphPayload) {
  const byId = new Map<string, Map<string, number>>();
  const known = new Set(base.nodes.map((n) => n.id));
  for (const edge of preview?.edges ?? []) {
    if (known.has(edge.source) === known.has(edge.target)) continue;
    const id = known.has(edge.source) ? edge.source : edge.target;
    const types = byId.get(id) ?? new Map<string, number>();
    const name = relationshipName(edge);
    types.set(name, (types.get(name) ?? 0) + 1);
    byId.set(id, types);
  }
  for (const node of base.nodes) {
    if (!node.hasMoreConnections || !node.connectionHints?.length || byId.has(node.id)) continue;
    byId.set(node.id, new Map(node.connectionHints.map((h) => [relationshipName(h), h.count])));
  }
  const summaries = new Map<string, string>();
  for (const [id, types] of byId) {
    const labels = [...types].slice(0, 3).map(([name, n]) => name + " × " + n);
    summaries.set(id, "Includes " + labels.join(" · ") + (types.size > 3 ? " …" : ""));
  }
  return summaries;
}
