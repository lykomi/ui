import { useState, type ReactNode } from "react";
import { Button } from "@lykomi/web-primitives";
import { Network, Route, ArrowUpRight, Layers } from "lucide-react";
import {
  primaryLabel,
  hasOwn,
  resolveCaption,
  relationshipName,
  type GraphPayload,
  type GraphNode,
} from "../model.ts";
import { GraphProvenance } from "./graph-provenance.tsx";

export function GraphResultCard({
  payload,
  title,
  args,
  open,
  action,
}: {
  payload: GraphPayload;
  title: string;
  args: unknown;
  open: (from?: string) => void;
  action?: ReactNode;
}) {
  const [sources, setSources] = useState(false);
  const [filter, setFilter] = useState("");
  const { nodes, edges, legend } = payload;
  const typeInfo = (n: GraphNode) =>
    legend && hasOwn(legend, primaryLabel(n)) ? legend[primaryLabel(n)] : undefined;
  const caption = (n: GraphNode) => resolveCaption(n, typeInfo(n)?.captionKey);
  const entry = nodes.find((n) => n.id === payload.meta?.expanded);
  const origin = entry ?? nodes[0];
  const groups = new Map<string, number>();
  const relations = new Map<string, number>();
  for (const node of nodes) {
    const space = node.workspaceName?.trim();
    if (space) groups.set(space, (groups.get(space) ?? 0) + 1);
  }
  for (const edge of edges) {
    const name = relationshipName(edge);
    if (name) relations.set(name, (relations.get(name) ?? 0) + 1);
  }
  const top = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const matching = sources
    ? nodes.filter((n) =>
        [caption(n), n.workspaceName, typeInfo(n)?.name ?? primaryLabel(n)]
          .join(" ")
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
      )
    : [];
  return (
    <section
      aria-label="Graph result"
      className="bg-card text-card-foreground border-border min-w-0 w-full rounded-xl border text-xs shadow-sm"
    >
      <header className="flex items-start gap-2 p-3">
        <span className="bg-primary/10 text-primary rounded-lg p-2">
          <Network className="size-4" />
        </span>
        <div className="min-w-0">
          <h4 className="text-sm font-semibold leading-snug break-words">{title}</h4>
          <div className="text-muted-foreground mt-1">
            {nodes.length} {nodes.length === 1 ? "node" : "nodes"} · {edges.length}{" "}
            {edges.length === 1 ? "link" : "links"}
            {payload.truncated && " · Partial result"}
          </div>
        </div>
      </header>
      <div className="space-y-2 px-3">
        {entry && (
          <div className="border-primary/50 border-l-2 pl-2">
            <span className="text-muted-foreground">Start · </span>
            {caption(entry)}
          </div>
        )}
        {relations.size > 0 && (
          <div className="flex flex-wrap gap-1">
            {top(relations).map(([name, count]) => (
              <span
                key={name}
                className="bg-muted max-w-full truncate rounded px-2 py-1"
                title={name}
              >
                {name} · {count}
              </span>
            ))}
            {relations.size > 3 && <span>+{relations.size - 3}</span>}
          </div>
        )}
        {top(groups).map(([space, count]) => (
          <button
            type="button"
            key={space}
            className="hover:text-primary flex w-full items-center gap-2 text-left"
            title={space}
            onClick={() => {
              setFilter(space);
              setSources(true);
            }}
          >
            <Layers className="text-muted-foreground size-3 shrink-0" />
            <span className="flex-1 truncate">{space}</span>
            <span className="bg-muted h-1.5 w-12 overflow-hidden rounded-full">
              <span
                className="bg-primary block h-full rounded-full"
                style={{ width: (100 * count) / nodes.length + "%" }}
              />
            </span>
            {count}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5 p-3">
        <Button type="button" size="sm" onClick={() => open()}>
          <ArrowUpRight />
          Open graph
        </Button>
        {origin && nodes.length > 1 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            title={"Find paths from " + caption(origin)}
            onClick={() => open(origin.id)}
          >
            <Route />
            Find paths
          </Button>
        )}
      </div>
      <div className="border-border flex flex-wrap items-center justify-between border-t px-2 py-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={sources}
          onClick={() => {
            setFilter("");
            setSources(!sources);
          }}
        >
          {sources ? "Hide sources" : "Show sources"}
        </Button>
        {action}
      </div>
      {sources && (
        <div className="space-y-2 px-3 pb-3">
          <input
            type="search"
            aria-label="Filter graph nodes"
            placeholder="Find a node or workspace"
            className="border-input bg-background w-full rounded-md border p-2"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="max-h-48 overflow-auto">
            {matching.slice(0, 50).map((n) => (
              <button
                type="button"
                key={n.id}
                className="hover:bg-muted flex w-full items-center gap-2 rounded-md p-1.5 text-left"
                aria-label={"Find paths from " + caption(n)}
                onClick={() => open(n.id)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium">{caption(n)}</span>
                  <span className="text-muted-foreground">
                    {[typeInfo(n)?.name ?? primaryLabel(n), n.workspaceName]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Route className="size-3.5 shrink-0" />
              </button>
            ))}
            {!matching.length && "No matching nodes"}
            {matching.length > 50 && "Showing 50 matches. Refine your search."}
          </div>
          <details>
            <summary className="cursor-pointer">Query and result</summary>
            <GraphProvenance payload={payload} args={args} />
          </details>
        </div>
      )}
    </section>
  );
}
