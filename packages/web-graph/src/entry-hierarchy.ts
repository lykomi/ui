import { endpointId, type EngineNode, type GraphModel } from "./use-graph-model.ts";

export const HIERARCHY_LEVEL_DISTANCE = 90;

/** Level by shortest distance from the entry, including incoming links. */
export function entryHierarchy(
  model: Pick<GraphModel, "nodes" | "links">,
  entryId: string | undefined,
  axis: "x" | "y",
) {
  const neighbours = new Map(model.nodes.map((node) => [node.id, new Set<string>()]));
  if (entryId === undefined || !neighbours.has(entryId)) return;
  for (const link of model.links) {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    if (source === undefined || target === undefined) continue;
    neighbours.get(source)?.add(target);
    neighbours.get(target)?.add(source);
  }

  const levels = new Map([[entryId, 0]]);
  const queue = [entryId];
  let deepest = 0;
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    const level = levels.get(id)! + 1;
    for (const next of neighbours.get(id) ?? []) {
      if (levels.has(next)) continue;
      levels.set(next, level);
      deepest = level;
      queue.push(next);
    }
  }
  const disconnected = deepest + 1;
  const center = (levels.size === model.nodes.length ? deepest : disconnected) / 2;
  const velocity = axis === "x" ? "vx" : "vy";
  const fixed = axis === "x" ? "fx" : "fy";

  let nodes = model.nodes;
  const align = () => {
    for (const node of nodes) {
      if (node[fixed] != null) continue;
      const level = levels.get(node.id) ?? disconnected;
      node[axis] = (level - center) * HIERARCHY_LEVEL_DISTANCE;
      node[velocity] = 0;
    }
  };
  // d3's force API uses the same closure for warmup and later simulation ticks.
  align.initialize = (initial: EngineNode[]) => {
    nodes = initial;
  };
  return align;
}
