import { isStructure } from "./exploration.ts";
import { endpointId, type GraphModel, type EngineLink } from "./use-graph-model.ts";
import type { GraphNode } from "./model.ts";

interface Step {
  node: GraphNode;
  via?: EngineLink;
  reverse?: boolean;
}

export function tracePath(model: Pick<GraphModel, "nodes" | "links">, start: string, end: string) {
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const first = nodes.get(start),
    last = nodes.get(end);
  if (!first || !last) return;
  const adjacent = new Map<string, Step[]>(model.nodes.map((n) => [n.id, []]));
  for (const via of model.links) {
    const a = endpointId(via.source),
      b = endpointId(via.target);
    if (a === undefined || b === undefined || a === b) continue;
    const source = nodes.get(a),
      target = nodes.get(b);
    if (!source || !target) continue;
    adjacent.get(a)!.push({ node: target, via, reverse: false });
    adjacent.get(b)!.push({ node: source, via, reverse: true });
  }
  // Prefer a chain of knowledge links even when membership in a shared
  // container offers a shorter route. Preserve the actual edge direction.
  function shortest(origin: GraphNode, allowStructure: boolean) {
    const queue = [origin.id];
    const seen = new Map<string, { step: Step; parent?: string }>([
      [origin.id, { step: { node: origin } }],
    ]);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      if (id === end) {
        const steps: Step[] = [];
        let cursor: string | undefined = end;
        while (cursor !== undefined) {
          const item: { step: Step; parent?: string } = seen.get(cursor)!;
          steps.push(item.step);
          cursor = item.parent;
        }
        steps.reverse();
        return {
          steps,
          structural: allowStructure,
          nodes: new Set(steps.map((s) => s.node.id)),
          edges: new Set(steps.flatMap((s) => (s.via ? [s.via.id] : []))),
        };
      }
      for (const step of adjacent.get(id)!) {
        if (seen.has(step.node.id) || (!allowStructure && step.via && isStructure(step.via)))
          continue;
        seen.set(step.node.id, { step, parent: id });
        queue.push(step.node.id);
      }
    }
  }
  return shortest(first, false) ?? shortest(first, true);
}
