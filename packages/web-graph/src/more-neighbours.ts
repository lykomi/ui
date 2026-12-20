import type { GraphPayload } from "./model.ts";

// Only evidence already returned by a user-initiated read. Never probe nodes on hover.
export function moreNeighbours(base: GraphPayload, preview?: GraphPayload) {
  const known = new Set(base.nodes.map((n) => n.id));
  const more = new Set<string>();
  for (const { source, target } of preview?.edges ?? []) {
    if (known.has(source) !== known.has(target)) more.add(known.has(source) ? source : target);
  }
  return more;
}
