import { isStructure } from "./exploration.ts";
import { endpointId, type GraphModel, type EngineLink } from "./use-graph-model.ts";
import type { GraphNode } from "./model.ts";

interface Step {
  node: GraphNode;
  via?: EngineLink;
  reverse?: boolean;
}

function route(steps: Step[]) {
  const edges = new Set(steps.flatMap((s) => (s.via ? [s.via.id] : [])));
  return {
    steps,
    structural: steps.some((s) => s.via && isStructure(s.via)),
    nodes: new Set(steps.map((s) => s.node.id)),
    edges,
    key: JSON.stringify([...edges].sort()),
  };
}
export type RoutePath = ReturnType<typeof route>;
type Drawing = Pick<GraphModel, "nodes" | "links">;
export function tracePath(model: Drawing, start: string, end: string) {
  return tracePaths(model, start, end, 1)[0];
}
export function tracePaths(
  model: Pick<GraphModel, "nodes" | "links">,
  start: string,
  end: string,
  limit = 3,
): RoutePath[] {
  // Choose the same three routes when reversing endpoints, even on ties.
  if (start > end)
    return tracePaths(model, end, start, limit).map(({ steps }) =>
      route(
        steps
          .map(({ node }, i) => {
            const incoming = steps[i + 1];
            return incoming ? { node, via: incoming.via, reverse: !incoming.reverse } : { node };
          })
          .reverse(),
      ),
    );
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const first = nodes.get(start),
    last = nodes.get(end);
  if (!first || !last) return [];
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
  // On equal length routes prefer a specific intermediary to a busy
  // shared hub. Count unique neighbours, not parallel relationship facts.
  const degrees = new Map(
    [...adjacent].map(([id, steps]) => [id, new Set(steps.map((step) => step.node.id)).size]),
  );
  const crowding = (path: RoutePath) =>
    path.steps.slice(1, -1).reduce((sum, step) => sum + (degrees.get(step.node.id) ?? 0), 0);
  for (const steps of adjacent.values())
    steps.sort((a, b) => (degrees.get(a.node.id) ?? 0) - (degrees.get(b.node.id) ?? 0));
  // Prefer a chain of knowledge links even when membership in a shared
  // container offers a shorter route. Preserve the actual edge direction.
  function shortest(
    origin: GraphNode,
    allowStructure: boolean,
    blocked: Set<string>,
    excluded: Set<string>,
  ) {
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
        return steps.reverse();
      }
      for (const step of adjacent.get(id)!) {
        if (
          blocked.has(step.node.id) ||
          (step.via && excluded.has(step.via.id)) ||
          seen.has(step.node.id) ||
          (!allowStructure && step.via && isStructure(step.via))
        )
          continue;
        seen.set(step.node.id, { step, parent: id });
        queue.push(step.node.id);
      }
    }
  }
  // Bounded loopless k-shortest paths. At each fork, exclude the next
  // edges already taken with this exact prefix, including parallel links.
  const paths: RoutePath[] = [];
  for (const structural of [false, true]) {
    const initial = shortest(first, structural, new Set(), new Set());
    if (!initial) continue;
    const pending = new Map<string, RoutePath>();
    const accepted: RoutePath[] = [];
    const seed = route(initial);
    pending.set(seed.key, seed);
    let budget = 48;
    while (pending.size) {
      const best = [...pending.values()].sort(
        (a, b) => a.edges.size - b.edges.size || crowding(a) - crowding(b),
      )[0]!;
      pending.delete(best.key);
      accepted.push(best);
      if (!paths.some((p) => p.key === best.key)) paths.push(best);
      if (paths.length >= limit) return paths;
      const blocked = new Set<string>();
      for (let i = 0; i < best.steps.length - 1 && budget > 0; i++, budget--) {
        const excluded = new Set<string>();
        const prefix = best.steps.slice(0, i + 1);
        for (const other of accepted) {
          if (prefix.every((s, j) => s.via?.id === other.steps[j]?.via?.id)) {
            const id = other.steps[i + 1]?.via?.id;
            if (id !== undefined) excluded.add(id);
          }
        }
        const fork = best.steps[i]!.node;
        const tail = shortest(fork, structural, blocked, excluded);
        blocked.add(fork.id);
        if (!tail) continue;
        const next = route([...prefix, ...tail.slice(1)]);
        if (!accepted.some((p) => p.key === next.key)) pending.set(next.key, next);
      }
    }
    if (!model.links.some(isStructure)) break;
  }
  return paths;
}
