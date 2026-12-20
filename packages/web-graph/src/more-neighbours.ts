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
