import { Check, X } from "lucide-react";
import { relationshipName, type GraphNode } from "./model.ts";
import { isStructure } from "./exploration.ts";
import type { RoutePath } from "./graph-path.ts";

export function PathComparison({
  paths,
  omitted,
  omit,
  colors,
  active,
  caption,
  kind,
  color,
  select,
  close,
}: {
  paths: RoutePath[];
  omitted?: string;
  omit: (key?: string) => void;
  colors?: string[];
  active: RoutePath;
  caption: (node: GraphNode) => string;
  kind: (node: GraphNode) => string;
  color: (node: GraphNode) => string;
  select: (key: string) => void;
  close: () => void;
}) {
  const visible = paths.filter((p) => p.key !== omitted);
  const sharedEdges = [...active.edges].filter((id) =>
    visible.every((p) => p.edges.has(id)),
  ).length;
  const common = (id: string) => visible.every((p) => p.nodes.has(id));
  const shared = active.steps.slice(1, -1).filter((s) => common(s.node.id)).length;
  return (
    <section
      aria-label="Compare paths"
      className="shrink-0 max-h-[36%] overflow-y-auto rounded-lg border bg-muted/30 text-xs"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-background px-3 py-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <strong>{visible.length} paths</strong>
          <span className="text-muted-foreground">
            {shared
              ? shared + " shared intermediate " + (shared === 1 ? "node" : "nodes")
              : "Only endpoints shared"}{" "}
            · {sharedEdges} shared {sharedEdges === 1 ? "link" : "links"}
          </span>
        </div>
        <button
          type="button"
          className="rounded-md p-1 hover:bg-accent"
          aria-label="Close comparison"
          onClick={close}
        >
          <X className="size-4" />
        </button>
      </div>
      {paths.length === 3 && (
        <div role="group" aria-label="Compare routes" className="flex flex-wrap gap-1 px-2 pt-2">
          {[undefined, ...paths.slice().reverse()].map((skip) => (
            <button
              type="button"
              key={skip?.key ?? "all"}
              aria-pressed={skip?.key === omitted}
              className="rounded-md border bg-background px-2 py-1 hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              onClick={() => omit(skip?.key)}
            >
              {skip
                ? "Paths " + paths.flatMap((p, i) => (p === skip ? [] : [i + 1])).join(" + ")
                : "All paths"}
            </button>
          ))}
        </div>
      )}
      <div
        className="grid gap-2 p-2"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 11rem),1fr))" }}
      >
        {paths.map((path, i) => {
          if (path.key === omitted) return null;
          const current = active.key === path.key;
          return (
            <button
              type="button"
              key={path.key}
              aria-pressed={current}
              onClick={() => select(path.key)}
              className="flex min-w-0 flex-col gap-0.5 rounded-lg border bg-background p-2 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
            >
              <span className="flex w-full flex-wrap items-center gap-1.5 border-b pb-2">
                {colors && (
                  <span
                    className="h-1 w-5 shrink-0 rounded-full"
                    style={{ backgroundColor: colors[i] }}
                  />
                )}
                <strong>Path {i + 1}</strong>
                <span className="text-muted-foreground">
                  {path.edges.size} {path.edges.size === 1 ? "hop" : "hops"} ·{" "}
                  {path.structural ? "Includes structure" : "Connections"}
                </span>
                {current && <Check className="ml-auto size-4 shrink-0 text-foreground" />}
              </span>
              {path.steps.map(({ node, via, reverse }) => {
                const differs = !common(node.id);
                return (
                  <span key={node.id} className="block w-full [overflow-wrap:anywhere]">
                    {via && (
                      <span
                        className={
                          "block py-0.5 pl-3 " +
                          (visible.every((p) => p.edges.has(via.id))
                            ? "text-muted-foreground"
                            : "font-semibold text-foreground")
                        }
                      >
                        <span aria-hidden="true">{reverse ? "↑" : "↓"} </span>
                        <span className="sr-only">{reverse ? "Incoming " : "Outgoing "}</span>
                        {relationshipName(via)}
                        {isStructure(via) ? " · Structure" : ""}
                      </span>
                    )}
                    <span
                      className={
                        "flex items-start gap-2 rounded-md px-1.5 py-1 " +
                        (differs ? "bg-primary/10 font-medium" : "text-muted-foreground")
                      }
                    >
                      <span
                        className="mt-1 size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: color(node) }}
                      />
                      <span className="min-w-0">
                        <span className="block text-[11px] text-muted-foreground">
                          {kind(node)}
                          {differs ? "" : " · Shared"}
                        </span>
                        {caption(node)}
                      </span>
                    </span>
                  </span>
                );
              })}
            </button>
          );
        })}
      </div>
    </section>
  );
}
