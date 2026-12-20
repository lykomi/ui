import { Check, X } from "lucide-react";
import { relationshipName, type GraphNode } from "./model.ts";
import { isStructure } from "./exploration.ts";
import type { RoutePath } from "./graph-path.ts";

export function PathComparison({
  paths,
  colors,
  active,
  caption,
  kind,
  color,
  select,
  close,
}: {
  paths: RoutePath[];
  colors?: string[];
  active: RoutePath;
  caption: (node: GraphNode) => string;
  kind: (node: GraphNode) => string;
  color: (node: GraphNode) => string;
  select: (key: string) => void;
  close: () => void;
}) {
  const common = (id: string) => paths.every((p) => p.nodes.has(id));
  const shared = active.steps.slice(1, -1).filter((s) => common(s.node.id)).length;
  return (
    <section
      aria-label="Compare paths"
      className="shrink-0 max-h-[42%] overflow-y-auto rounded-lg border bg-muted/30 text-xs"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-background px-3 py-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <strong>{paths.length} paths</strong>
          <span className="text-muted-foreground">
            {shared
              ? shared + " shared intermediate " + (shared === 1 ? "node" : "nodes")
              : "Only endpoints shared"}{" "}
            · Highlighted steps differ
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
      <div
        className="grid gap-2 p-2"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 16rem),1fr))" }}
      >
        {paths.map((path, i) => {
          const current = active.key === path.key;
          return (
            <button
              type="button"
              key={path.key}
              aria-pressed={current}
              onClick={() => select(path.key)}
              className="flex min-w-0 flex-col gap-1 rounded-lg border bg-background p-3 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
            >
              <span className="flex w-full items-center gap-2 border-b pb-2">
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
                {current && <Check className="ml-auto size-4 shrink-0 text-primary" />}
              </span>
              {path.steps.map(({ node, via, reverse }) => {
                const differs = !common(node.id);
                return (
                  <span key={node.id} className="block w-full [overflow-wrap:anywhere]">
                    {via && (
                      <span
                        className={
                          "block py-1 pl-3 " +
                          (paths.every((p) => p.edges.has(via.id))
                            ? "text-muted-foreground"
                            : "font-medium text-primary")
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
                        "flex items-start gap-2 rounded-md p-1.5 " +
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
