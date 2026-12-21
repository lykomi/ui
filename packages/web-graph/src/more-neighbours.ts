import type { GraphPayload } from "./model.ts";

// Only evidence already returned by the initial read or a preview. Never probe nodes on hover.
export function moreNeighbours(base: GraphPayload, preview?: GraphPayload) {
  const known = new Set(base.nodes.map((n) => n.id));
  const more = new Set(base.nodes.filter((n) => n.hasMoreConnections === true).map((n) => n.id));
  const loaded = new Set(base.edges.map((e) => e.id));
  for (const { id, source, target } of preview?.edges ?? []) {
    if (loaded.has(id)) continue;
    if (known.has(source)) more.add(source);
    if (known.has(target)) more.add(target);
  }
  return more;
}

import { relationshipName } from "./model.ts";

export function expansionSummaries(base: GraphPayload, preview?: GraphPayload) {
  const byId = new Map<string, Map<string, number>>();
  const known = new Set(base.nodes.map((n) => n.id));
  const loaded = new Set(base.edges.map((e) => e.id));
  for (const edge of preview?.edges ?? []) {
    if (loaded.has(edge.id)) continue;
    loaded.add(edge.id);
    for (const id of new Set([edge.source, edge.target])) {
      if (!known.has(id)) continue;
      const types = byId.get(id) ?? new Map<string, number>();
      const name = relationshipName(edge);
      types.set(name, (types.get(name) ?? 0) + 1);
      byId.set(id, types);
    }
  }
  for (const node of base.nodes) {
    if (!node.hasMoreConnections || !node.connectionHints?.length || byId.has(node.id)) continue;
    byId.set(node.id, new Map(node.connectionHints.map((h) => [relationshipName(h), h.count])));
  }
  const summaries = new Map<string, string>();
  for (const [id, types] of byId) {
    const labels = [...types].slice(0, 3).map(([name, n]) => name + " × " + n);
    summaries.set(id, "Known connections · " + labels.join(" · ") + (types.size > 3 ? " …" : ""));
  }
  return summaries;
}
