import { frontier, bridgeSearch, startBridge } from "./bridge-search.ts";
import { isStructure } from "./exploration.ts";
import { GraphDropdown } from "./graph-dropdown.tsx";
import { useEffect, useRef, useState } from "react";
import { Search, X, ArrowRight, Folder, Network } from "lucide-react";
import { connectionSlice, discover } from "./connection-search.ts";
import { type ConnectionTarget, type ExpansionSource } from "./exploration.ts";
import {
  mergeGraphPayloads,
  primaryLabel,
  resolveCaption,
  type GraphNode,
  type GraphPayload,
} from "./model.ts";

// Include already discovered alternatives even if the host is offline.
// Keep unrelated branches out of the visible graph.
export function directRoutes(available: GraphPayload, from: string, to: string) {
  const edges = available.edges.filter((e) => !isStructure(e));
  return connectionSlice({ ...available, edges }, from, to);
}

export const finderWidth = (width: number) => Math.min(416, width * 0.85);

function ResultMetadata({ kind, workspace }: { kind?: string; workspace?: string }) {
  if (!kind && !workspace) return null;
  return (
    <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {kind && (
        <span className="max-w-full truncate" title={kind}>
          {kind}
        </span>
      )}
      {workspace && (
        <span className="flex min-w-0 items-center gap-1">
          <Folder aria-hidden className="size-3 shrink-0" />
          <span className="sr-only">Location </span>
          <span className="truncate" title={workspace}>
            {workspace}
          </span>
        </span>
      )}
    </span>
  );
}

function DestinationRow({
  title,
  kind,
  workspace,
  onSelect,
}: {
  title: string;
  kind?: string;
  workspace?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onSelect}
    >
      <span className="min-w-0">
        <span className="block font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
          {title}
        </span>
        <ResultMetadata kind={kind} workspace={workspace} />
      </span>
      <ArrowRight aria-hidden className="size-4 text-muted-foreground" />
    </button>
  );
}

export function ConnectionFinder({
  width,
  base,
  onDiscover,
  onFrontier,
  origin,
  changeStart,
  source,
  caption,
  captionKeys,
  kind,
  close,
  choose,
}: {
  width: number;
  base: GraphPayload;
  onFrontier?: (value?: ReturnType<typeof frontier>) => void;
  onDiscover?: (graph: GraphPayload) => void;
  origin: GraphNode;
  changeStart: (id: string) => void;
  source?: ExpansionSource;
  captionKeys?: Record<string, string>;
  caption: (n: GraphNode) => string;
  kind: (n: GraphNode) => string;
  close: () => void;
  choose: (id: string, slice: GraphPayload, available?: GraphPayload) => void;
}) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<ConnectionTarget[]>([]);
  const [notice, setNotice] = useState("");
  const [nearby, setNearby] = useState<GraphPayload>();
  const [progress, setProgress] = useState<{
    target: string;
    start: number;
    end?: number;
    checked?: number;
  }>();
  const [retry, setRetry] = useState<ConnectionTarget>();
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState("");
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const active = !!busy;
  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const lookup = source?.lookup;
  const text = query.trim();
  useEffect(() => {
    setBusy("");
    setNearby(undefined);
    setRetry(undefined);
    setNotice("");
    setProgress(undefined);
    return () => {
      request.current?.abort();
      onFrontier?.();
    };
  }, [source, base, onFrontier, origin.id]);
  useEffect(() => {
    setRemote([]);
    setFailed(false);
    if (!lookup || text.length < 2 || nearby || busy) {
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const items = await lookup(origin, text, controller.signal);
        if (!controller.signal.aborted) setRemote(items);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, lookup, origin, nearby, busy, base]);
  const graph = nearby ?? base;
  const ids = new Set(base.nodes.map((n) => n.id));
  const keys = new Map(
    Object.entries(graph.legend ?? {}).map(([label, hint]) => [label, hint.captionKey]),
  );
  for (const [label, key] of Object.entries(captionKeys ?? {})) keys.set(label, key);
  const label = (n: GraphNode) =>
    ids.has(n.id) ? caption(n) : resolveCaption(n, keys.get(primaryLabel(n)));
  const rows = graph.nodes
    .filter((n) => n.id !== origin.id && label(n).toLowerCase().includes(text.toLowerCase()))
    .sort((a, b) => Number(ids.has(a.id)) - Number(ids.has(b.id)));
  async function find(target?: GraphNode | ConnectionTarget, deeper = false) {
    setElapsed(0);
    setRetry(undefined);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const probe = new AbortController();
    const stop = () => probe.abort();
    signal.addEventListener("abort", stop, { once: true });
    setNotice("");
    if (target) {
      const start = frontier(base, origin.id);
      onFrontier?.(start);
      setProgress({
        target: "load" in target ? target.label : label(target),
        start: start.nodes.size - 1,
      });
    }
    setBusy(target ? "Loading destination…" : "Discovering nearby connections…");
    try {
      if (target && "load" in target && target.loadPath && source) {
        setBusy(deeper ? "Searching further in both directions…" : "Checking both ends…");
        const page = await target.loadPath(signal, deeper);
        if (signal.aborted) return;
        if (page) {
          const id = page.meta?.expanded;
          if (id === origin.id) {
            setNotice("Choose a different destination.");
            return;
          }
          if (page.edges.length) {
            if (typeof id !== "string" || !directRoutes(page, origin.id, id))
              throw new Error("Missing path endpoints");
            const joined = mergeGraphPayloads(graph, page);
            const slice = directRoutes(joined, origin.id, id)!;
            onDiscover?.(page);
            choose(id, slice, page.meta?.morePaths === true ? joined : undefined);
            return;
          }
          const limit = page.meta?.maxHops;
          const depth = typeof limit === "number" ? " up to " + limit + " hops" : "";
          setNotice(
            (page.truncated ? "Search limit reached. No route confirmed" : "No connection found") +
              depth +
              ". " +
              (deeper ? "Try a closer destination." : "Try a wider search."),
          );
          if (!deeper) setRetry(target);
          return;
        }
      }
      const pending =
        target && "load" in target && source?.paths
          ? startBridge(graph, origin.id, source, probe.signal)
          : undefined;
      void pending?.then((page) => {
        if (page && !probe.signal.aborted)
          setProgress((prev) => prev && { ...prev, checked: page.edges.length });
      });
      const goal =
        target &&
        ("load" in target && typeof target.load === "function"
          ? await target.load(signal)
          : (target as GraphNode));
      if (signal.aborted) return;
      const id = goal && ("nodes" in goal ? goal.meta?.expanded : goal.id);
      if (id === origin.id) {
        setNotice("Choose a different destination.");
        return;
      }
      const destination = goal && ("nodes" in goal ? goal.nodes.find((n) => n.id === id) : goal);
      const available = goal && "nodes" in goal ? mergeGraphPayloads(graph, goal) : graph;
      if (destination && typeof id === "string" && source) {
        const slice = directRoutes(available, origin.id, id);
        if (slice) {
          choose(id, slice, available);
          return;
        }
      }
      if (destination) {
        const end = frontier(available, destination.id);
        setProgress((prev) => prev && { ...prev, end: end.nodes.size - 1 });
        const start = frontier(base, origin.id);
        if (ids.has(destination.id)) {
          const known = frontier(base, destination.id);
          onFrontier?.({
            nodes: new Set([...start.nodes, ...known.nodes]),
            edges: new Set([...start.edges, ...known.edges]),
          });
        }
      }
      if (target) setBusy("Searching for connecting paths…");
      const server =
        destination && source?.paths
          ? goal && "nodes" in goal
            ? await bridgeSearch(
                available,
                goal,
                origin.id,
                destination.id,
                source,
                signal,
                (s) => source.paths!(origin, destination, s, "first"),
                pending,
              )
            : await source.paths(origin, destination, signal, "first")
          : null;
      if (signal.aborted) return;
      const result = server
        ? { graph: mergeGraphPayloads(graph, server), partial: !!server.truncated }
        : source && !nearby
          ? await discover(base, origin, source, signal, goal)
          : { graph, partial: false };
      if (signal.aborted) return;
      onDiscover?.(result.graph);
      if (!target) {
        setNearby(result.graph);
        setQuery("");
        setNotice(
          result.partial
            ? "Some branches were unavailable or capped. Showing available results."
            : "Showing up to two hops from the starting point.",
        );
        return;
      }
      const slice = typeof id === "string" && connectionSlice(result.graph, origin.id, id);
      if (!slice || typeof id !== "string") {
        setNotice(
          result.partial
            ? "No path found within the search limits. Try a closer node."
            : "No path found in the searched connections. Try another destination.",
        );
        return;
      }
      choose(
        id,
        { ...slice, truncated: result.partial || slice.truncated },
        server?.meta?.morePaths === true ? result.graph : undefined,
      );
    } catch {
      if (!signal.aborted) setNotice("Could not load this connection. Try another item or retry.");
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
      if (!signal.aborted) {
        setBusy("");
        setProgress(undefined);
        onFrontier?.();
      }
    }
  }
  return (
    <section
      aria-label="Find connections"
      style={{ width: width > 0 ? finderWidth(width) : "85%" }}
      className="pointer-events-auto absolute inset-y-0 right-0 z-30 overflow-auto border-l bg-background p-4 text-sm shadow-xl"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="space-y-3 break-words">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Find connections</h3>
          <button
            type="button"
            aria-label="Close connection search"
            className="rounded-md p-1 hover:bg-accent"
            onClick={close}
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="rounded-xl border bg-muted/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">From</span>
            {!busy && base.nodes.length > 1 && (
              <GraphDropdown
                label="Change starting point"
                className="max-w-40 shrink-0"
                value=""
                options={[
                  { value: "", label: "Change start" },
                  ...base.nodes
                    .filter((n) => n.id !== origin.id)
                    .map((n) => ({ value: "n" + n.id, label: caption(n) })),
                ]}
                onChange={(v) => {
                  if (v) changeStart(v.slice(1));
                }}
              />
            )}
          </div>
          <p className="mt-1.5 font-semibold leading-snug [overflow-wrap:anywhere]">
            {caption(origin)}
          </p>
          <ResultMetadata kind={kind(origin)} workspace={origin.workspaceName} />
        </div>
        {progress && (
          <div
            aria-label="Search progress"
            role="group"
            className="space-y-2 border-l-2 border-dashed border-primary/40 pl-3 text-xs text-muted-foreground"
          >
            <div>Start · {progress.start} known neighbours</div>
            {progress.checked !== undefined && <div>Branch checked · {progress.checked} links</div>}
            <div className="flex items-center gap-2 text-primary">
              <span className="size-2 rounded-full bg-primary motion-safe:animate-pulse" />
              {elapsed >= 2
                ? "Looking for a meeting point · " + elapsed + " s"
                : "Looking for a meeting point"}
            </div>
            <div>
              Destination{progress.end !== undefined && " · " + progress.end + " known neighbours"}
            </div>
            <div className="line-clamp-2 text-sm font-medium text-foreground">
              {progress.target}
            </div>
            <button
              type="button"
              className="font-medium text-primary"
              onClick={() => {
                request.current?.abort();
                setBusy("");
                setProgress(undefined);
                onFrontier?.();
                setNotice("Search stopped.");
              }}
            >
              Stop search
            </button>
          </div>
        )}
        <label className="flex items-center gap-2 rounded-md border px-3 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-4" />
          <input
            autoFocus
            type="search"
            aria-label="Find destination"
            value={query}
            onChange={(e) => {
              setRetry(undefined);
              setQuery(e.target.value);
              setNotice("");
            }}
            disabled={!!busy}
            placeholder={
              lookup && !nearby ? "Search this graph and accessible items…" : "Search destinations…"
            }
            className="h-9 min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
        {source && (
          <button
            type="button"
            disabled={!!busy}
            className="inline-flex items-center gap-2 text-xs font-medium text-primary"
            onClick={() => {
              if (nearby) {
                setNearby(undefined);
                setNotice("");
                setQuery("");
              } else void find();
            }}
          >
            <Network className="size-4" />
            {nearby ? "Back to item search" : "Discover nearby · up to 12 branches"}
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          {source?.paths
            ? "Search includes server paths in both directions."
            : "Search uses both directions."}{" "}
          Opening a route resets focus and filters. Only its paths are added.
        </p>
        <div role="status" className="text-xs text-muted-foreground">
          {busy ||
            notice ||
            (failed
              ? "Item search unavailable. Try a graph node."
              : searching
                ? "Searching items…"
                : !rows.length && !remote.length
                  ? "No matching destinations."
                  : "")}
        </div>
        {!busy && retry && (
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md border border-primary/40 px-3 py-2 text-xs font-medium text-primary hover:bg-accent"
            onClick={() => void find(retry, true)}
          >
            <Network className="size-4 shrink-0" />
            <span className="shrink-0">Search deeper</span>
            <span className="truncate text-muted-foreground">{retry.label}</span>
          </button>
        )}
        {!busy && (
          <>
            {remote.length > 0 && (
              <div>
                <h4 className="text-xs font-medium text-muted-foreground">Accessible items</h4>
                {remote.map((item, i) => (
                  <DestinationRow
                    key={i}
                    title={item.label}
                    kind={item.detail}
                    workspace={item.location}
                    onSelect={() => void find(item)}
                  />
                ))}
              </div>
            )}
            <div>
              <h4 className="text-xs font-medium text-muted-foreground">
                {nearby ? "Nearby" : "In this graph"} · {rows.length}
              </h4>
              {rows.slice(0, 60).map((n) => (
                <DestinationRow
                  key={n.id}
                  title={label(n)}
                  kind={ids.has(n.id) ? kind(n) : "New"}
                  workspace={n.workspaceName}
                  onSelect={() => void find(n)}
                />
              ))}
              {rows.length > 60 && <p>Showing 60 results. Narrow your search to see more.</p>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
