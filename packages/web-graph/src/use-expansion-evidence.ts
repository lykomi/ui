import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isStructure, type ExpansionSource } from "./exploration.ts";
import { emptyGraphPayload, mergeGraphPayloads, type GraphPayload } from "./model.ts";
import { moreNeighbours, expansionSummaries } from "./more-neighbours.ts";

type Evidence = { page: GraphPayload; complete: Set<string> };
const empty = (): Evidence => ({ page: emptyGraphPayload(), complete: new Set() });

// Evidence is local to this drawing. Keep only the metadata needed to count
// outstanding edges, never cached captions, details or navigable records.
export function rememberEvidence(old: Evidence, page: GraphPayload, anchor?: string): Evidence {
  const complete = new Set(old.complete);
  const replace = anchor && !page.truncated;
  if (replace) complete.add(anchor);
  else if (anchor) complete.delete(anchor);
  const prior = replace
    ? {
        ...old.page,
        edges: old.page.edges.filter(
          (e) => isStructure(e) || (e.source !== anchor && e.target !== anchor),
        ),
      }
    : old.page;
  const merged = mergeGraphPayloads(prior, page);
  // Dropping even one incident edge makes the cached answer incomplete.
  for (const edge of merged.edges.slice(0, -2000)) {
    complete.delete(edge.source);
    complete.delete(edge.target);
  }
  const edges = merged.edges
    .slice(-2000)
    .map(({ id, source, target, type, emphasis }) => ({ id, source, target, type, emphasis }));
  const used = new Set(edges.flatMap((e) => [e.source, e.target]));
  const nodes = merged.nodes
    .filter((n) => used.has(n.id))
    .map(({ id, workspaceName, properties }) => ({
      id,
      workspaceName,
      properties: { sourceWorkspaceId: properties?.sourceWorkspaceId },
    }));
  return { page: { ...emptyGraphPayload(), nodes, edges }, complete };
}

export function changedAnchors(previous: GraphPayload, current: GraphPayload) {
  const known = new Set(previous.edges.map((e) => e.id));
  const changed = new Set(
    current.edges.flatMap((e) => (known.has(e.id) || isStructure(e) ? [] : [e.source, e.target])),
  );
  return previous.nodes.filter((n) => n.hasMoreConnections && changed.has(n.id)).map((n) => n.id);
}

export function useExpansionEvidence(data: GraphPayload, source?: ExpansionSource) {
  const [state, set] = useState(empty);
  const previous = useRef({ data, source });
  const evidence = useRef(state);
  evidence.current = state;
  const recordDiscovery = useCallback(
    (page: GraphPayload, anchor?: string) => set((old) => rememberEvidence(old, page, anchor)),
    [],
  );
  useEffect(() => {
    const old = previous.current;
    previous.current = { data, source };
    const nodes = new Map(data.nodes.map((n) => [n.id, n]));
    if (old.source !== source || old.data.nodes.some((n) => !nodes.has(n.id))) {
      set(empty());
      return;
    }
    if (!source || old.data === data) return;
    // A route may consume the last sampled edge without exhausting the
    // branch. Reconcile only the affected anchors, never the whole drawing.
    const controller = new AbortController();
    const { signal } = controller;
    const targets = changedAnchors(old.data, data)
      .filter((id) => !evidence.current.complete.has(id))
      .slice(0, 2);
    for (const id of targets) {
      const node = nodes.get(id);
      if (!node) continue;
      void source
        .load(node, { direction: "both", perspective: "connections" }, signal)
        .then((page) => {
          if (page && !signal.aborted) recordDiscovery(page, id);
        })
        .catch(() => {
          /* Optional evidence must never block the path. */
        });
    }
    return () => controller.abort();
  }, [data, source, recordDiscovery]);
  return useMemo(() => {
    const base = {
      ...data,
      nodes: data.nodes.map((n) =>
        state.complete.has(n.id) ? { ...n, hasMoreConnections: false } : n,
      ),
    };
    return {
      recordDiscovery,
      more: moreNeighbours(base, state.page),
      summaries: expansionSummaries(base, state.page),
    };
  }, [state, data, recordDiscovery]);
}
