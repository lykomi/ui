import { Crosshair, Highlighter, ArrowDownLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { relationshipName, type GraphNode } from "./model.ts";
import { endpointId, type EngineLink } from "./use-graph-model.ts";

export function GraphConnections({
  node,
  nodes,
  links,
  captionOf,
  onChoose,
  marked,
  onMark,
  focused,
  explore,
  onFocus,
  color,
}: {
  node: GraphNode;
  nodes: GraphNode[];
  links: EngineLink[];
  captionOf: (node: GraphNode) => string;
  onChoose: (node: GraphNode) => void;
  marked: boolean;
  onMark: () => void;
  focused: boolean;
  explore: () => void;
  onFocus: (node: GraphNode) => void;
  color: (node: GraphNode) => string;
}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rows = links.flatMap((link) => {
    const source = endpointId(link.source),
      target = endpointId(link.target);
    if (source !== node.id && target !== node.id) return [];
    const outgoing = source === node.id;
    const id = outgoing ? target : source;
    const other = id !== undefined && byId.get(id);
    return other ? [{ link, other, outgoing }] : [];
  });
  return (
    <section className="mb-4">
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground"
          onClick={explore}
        >
          Explore further
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs hover:bg-accent"
          onClick={() => onFocus(node)}
        >
          <Crosshair className="size-3.5" />
          {focused ? "Exit focus" : "Focus"}
        </button>
        <button
          type="button"
          aria-pressed={marked}
          onClick={onMark}
          className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-accent aria-pressed:bg-accent"
        >
          <Highlighter className="size-3.5" />
          {marked ? "Remove highlight" : "Highlight node"}
        </button>
      </div>
      <h3 className="text-muted-foreground text-xs font-medium">
        Visible connections · {rows.length}
      </h3>
      <div className="mt-2 divide-y divide-border/60">
        {rows.map(({ link, other, outgoing }) => (
          <button
            type="button"
            key={link.id}
            onClick={() => onChoose(other)}
            className="flex items-center gap-2 w-full rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
          >
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: color(other) }}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {outgoing ? (
                  <ArrowUpRight className="size-3" />
                ) : (
                  <ArrowDownLeft className="size-3" />
                )}
                {outgoing ? "To" : "From"} · <span title={link.type}>{relationshipName(link)}</span>
              </span>
              <span className="block break-words">{captionOf(other)}</span>
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </section>
  );
}
