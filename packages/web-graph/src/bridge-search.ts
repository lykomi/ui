import { isStructure, type ExpansionSource } from "./exploration.ts";
import { mergeGraphPayloads, type GraphPayload } from "./model.ts";
import { connectionSlice } from "./connection-search.ts";

// Start at most one speculative read on an explicit destination choice.
// A single workspace crossing can join two large hubs in either direction.
export function startBridge(
  graph: GraphPayload,
  from: string,
  source: ExpansionSource,
  signal: AbortSignal,
) {
  const adjacent = new Set<string>();
  for (const e of graph.edges) {
    if (isStructure(e)) continue;
    if (e.source === from) adjacent.add(e.target);
    if (e.target === from) adjacent.add(e.source);
  }
  adjacent.delete(from);
  const candidates = graph.nodes.filter((n) => adjacent.has(n.id));
  const remote = candidates.filter((n) => !!n.properties?.sourceWorkspaceId);
  const pivot =
    remote.length === 1 ? remote[0] : candidates.length === 1 ? candidates[0] : undefined;
  if (!pivot) return;
  return (async () => {
    try {
      return await source.load(pivot, { direction: "both", perspective: "connections" }, signal);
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
  const links = goal.edges.filter((e) => !isStructure(e));
  const next = new Set(
    links.flatMap((e) => (e.source === to ? [e.target] : e.target === to ? [e.source] : [])),
  );
  next.delete(to);
  const pivot = next.size === 1 ? goal.nodes.find((n) => next.has(n.id)) : undefined;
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
              { direction: "both", perspective: "connections" },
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
