import { mergeGraphPayloads, type GraphNode, type GraphPayload } from "./model.ts";
import { isStructure, type ExpansionSource } from "./exploration.ts";
import { tracePaths } from "./graph-path.ts";

export function connectionSlice(data: GraphPayload, from: string, to: string) {
  const paths = tracePaths({ nodes: data.nodes, links: data.edges }, from, to);
  if (!paths.length || from === to) return;
  const nodes = new Set(paths.flatMap((p) => [...p.nodes]));
  const edges = new Set(paths.flatMap((p) => [...p.edges]));
  return {
    kind: data.kind,
    version: data.version,
    legend: data.legend,
    nodes: data.nodes.filter((n) => nodes.has(n.id)),
    edges: data.edges.filter((e) => edges.has(e.id)),
    truncated: data.truncated,
  };
}

// One admitted read per endpoint can reveal a common neighbour without
// walking its children. For discovery, fan out over one bounded frontier.
export async function discover(
  base: GraphPayload,
  start: GraphNode,
  source: ExpansionSource,
  signal: AbortSignal,
  target?: GraphNode | GraphPayload,
) {
  let partial = !!base.truncated;
  const read = async (node: GraphNode) => {
    if (signal.aborted) return;
    try {
      const payload = await source.load(node, { direction: "both", perspective: "connections" });
      if (payload) return payload;
    } catch {
      /* Keep the successful branches and report partial coverage. */
    }
    partial = true;
  };
  let graph = base;
  function join(data?: GraphPayload) {
    if (!data) return;
    if (data.truncated) partial = true;
    graph = mergeGraphPayloads(graph, {
      ...data,
      edges: data.edges.filter((e) => !isStructure(e)),
    });
  }
  const [a, b] = await Promise.all([
    read(start),
    target && ("edges" in target ? target : read(target)),
  ]);
  join(a);
  join(b);
  const end = target && ("edges" in target ? target.meta?.expanded : target.id);
  if (target && typeof end !== "string") throw new Error("Missing destination");
  const linked =
    typeof end === "string" &&
    tracePaths({ nodes: graph.nodes, links: graph.edges }, start.id, end, 1)[0];
  if (!linked || linked.structural) {
    const anchors = new Set([start.id, ...(typeof end === "string" ? [end] : [])]);
    const next = new Set<string>();
    for (const e of graph.edges) {
      if (isStructure(e)) continue;
      if (anchors.has(e.source)) next.add(e.target);
      if (anchors.has(e.target)) next.add(e.source);
    }
    const frontier = graph.nodes.filter((n) => next.has(n.id) && !anchors.has(n.id));
    if (frontier.length > 12) partial = true;
    for (let i = 0; i < Math.min(12, frontier.length) && !signal.aborted; i += 3) {
      const results = await Promise.all(frontier.slice(i, i + 3).map(read));
      results.forEach(join);
    }
  }
  if (!target) {
    // Limit discovery to the reachable two-hop neighbourhood. Unrelated
    // nodes already drawn in the background are not nearby results.
    const reached = new Set([start.id]);
    const links = graph.edges.filter((e) => !isStructure(e));
    for (let i = 0; i < 2; i++) {
      const before = new Set(reached);
      for (const e of links) {
        if (before.has(e.source)) reached.add(e.target);
        if (before.has(e.target)) reached.add(e.source);
      }
    }
    graph = {
      ...graph,
      nodes: graph.nodes.filter((n) => reached.has(n.id)),
      edges: links.filter((e) => reached.has(e.source) && reached.has(e.target)),
    };
  }
  return { graph, partial };
}
