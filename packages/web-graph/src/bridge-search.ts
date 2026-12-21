import { isStructure, type ExpansionSource } from "./exploration.ts";
import { mergeGraphPayloads, type GraphPayload } from "./model.ts";
import { connectionSlice } from "./connection-search.ts";

// A host may annotate every node, or only nodes from another workspace.
// Compare identities when available. Never infer identity from display text.
function singleBranch(graph: GraphPayload, from: string) {
  const adjacent = new Set<string>();
  for (const e of graph.edges) {
    if (isStructure(e)) continue;
    if (e.source === from) adjacent.add(e.target);
    if (e.target === from) adjacent.add(e.source);
  }
  adjacent.delete(from);
  const candidates = graph.nodes.filter((n) => adjacent.has(n.id));
  if (candidates.length === 1) return candidates[0];
  const home = graph.nodes.find((n) => n.id === from)?.properties?.sourceWorkspaceId;
  const remote = candidates.filter((n) => {
    const workspace = n.properties?.sourceWorkspaceId;
    return typeof workspace === "string" && workspace.length > 0 && workspace !== home;
  });
  if (remote.length === 1) return remote[0];
  if (remote.length < 2) return;
  // Several workspaces can be reachable. Prefer a unique relationship
  // branch over a repeated fan-out. Count local branches as well.
  const byType = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (isStructure(edge) || !edge.type) continue;
    const id = edge.source === from ? edge.target : edge.target === from ? edge.source : undefined;
    if (!id || id === from) continue;
    const ids = byType.get(edge.type) ?? new Set<string>();
    ids.add(id);
    byType.set(edge.type, ids);
  }
  const singles = new Set([...byType.values()].flatMap((ids) => (ids.size === 1 ? [...ids] : [])));
  const distinct = remote.filter((n) => singles.has(n.id));
  return distinct.length === 1 ? distinct[0] : undefined;
}

// Start at most one speculative read on an explicit destination choice.
// A single workspace crossing can join two large hubs in either direction.
export function startBridge(
  graph: GraphPayload,
  from: string,
  source: ExpansionSource,
  signal: AbortSignal,
) {
  const pivot = singleBranch(graph, from);
  if (!pivot) return;
  return (async () => {
    try {
      return await source.load(
        pivot,
        { direction: "both", perspective: "connections", pathProbe: true },
        signal,
      );
    } catch {
      return null;
    }
  })();
}

// A fresh lookup already admitted the far end. When it has just one
// neighbour, one read there can join both drawings without a second
// endpoint pass. Give the regular search a bounded head start delay.
export async function bridgeSearch(
  available: GraphPayload,
  goal: GraphPayload,
  from: string,
  to: string,
  source: ExpansionSource,
  signal: AbortSignal,
  first: (signal: AbortSignal) => Promise<GraphPayload | null>,
  pending?: Promise<GraphPayload | null>,
) {
  const pivot = pending ? undefined : singleBranch(goal, to);
  if (
    (!pending && !pivot) ||
    !available.edges.some((e) => !isStructure(e) && (e.source === from || e.target === from))
  )
    return first(signal);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    signal.throwIfAborted();
    const probe = async () => {
      try {
        const page = pending
          ? await pending
          : await source.load(
              pivot!,
              { direction: "both", perspective: "connections", pathProbe: true },
              controller.signal,
            );
        if (!page || controller.signal.aborted) return;
        const joined = mergeGraphPayloads(available, page);
        const slice = connectionSlice(
          { ...joined, edges: joined.edges.filter((e) => !isStructure(e)) },
          from,
          to,
        );
        if (slice) return { ...slice, meta: { morePaths: true } };
      } catch {
        // A missing or unreadable bridge never replaces the normal path search.
      }
    };
    const attempt = probe();
    const result = await Promise.race([
      attempt,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 800);
      }),
    ]);
    signal.throwIfAborted();
    if (result) return result;
    const fallback = first(controller.signal);
    return await Promise.race([fallback, attempt.then((hit) => hit ?? fallback)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

// Only paint existing links. A highlighted spoke is a search branch, not
// evidence of a complete path to the destination.
export function frontier(graph: GraphPayload, id: string) {
  const nodes = new Set([id]),
    edges = new Set<string>();
  for (const e of graph.edges) {
    if (isStructure(e) || e.source === e.target) continue;
    if (e.source !== id && e.target !== id) continue;
    nodes.add(e.source === id ? e.target : e.source);
    edges.add(e.id);
  }
  return { nodes, edges };
}
