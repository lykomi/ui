import {
  Crosshair,
  Highlighter,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Network,
} from "lucide-react";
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
      <div className="mb-5 grid grid-cols-[minmax(0,1fr)_2rem_2rem] gap-1.5">
        <button
          type="button"
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground"
          onClick={explore}
        >
          <Network aria-hidden className="size-3.5 shrink-0" />
          Find connections
        </button>
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-md border hover:bg-accent aria-pressed:bg-accent aria-pressed:text-primary"
          title={focused ? "Exit focus" : "Focus"}
          aria-pressed={focused}
          onClick={() => onFocus(node)}
        >
          <Crosshair className="size-3.5" />
          <span className="sr-only">{focused ? "Exit focus" : "Focus"}</span>
        </button>
        <button
          type="button"
          aria-pressed={marked}
          title={marked ? "Remove highlight" : "Highlight node"}
          onClick={onMark}
          className="inline-flex items-center justify-center rounded-md border hover:bg-accent aria-pressed:bg-accent aria-pressed:text-primary"
        >
          <Highlighter className="size-3.5" />
          <span className="sr-only">{marked ? "Remove highlight" : "Highlight node"}</span>
        </button>
      </div>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        Visible connections<span className="sr-only"> · </span>
        <span className="rounded-full bg-muted px-2 text-xs tabular-nums text-muted-foreground">
          {rows.length}
        </span>
      </h3>
      {!rows.length && (
        <p className="mt-2 text-xs text-muted-foreground">No connections in this view.</p>
      )}
      <ul className="mt-2 divide-y divide-border/60">
        {rows.map(({ link, other, outgoing }) => (
          <li key={link.id}>
            <button
              type="button"
              onClick={() => onChoose(other)}
              className="flex items-start gap-2 w-full rounded-md px-1 py-2.5 text-left text-sm hover:bg-accent"
            >
              <span
                className="mt-1.5 size-2 shrink-0 rounded-full"
                style={{ backgroundColor: color(other) }}
              />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block break-words text-pretty font-medium leading-5">
                  {captionOf(other).replace(/ +([?!.,])$/, "$1")}
                </span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {outgoing ? (
                    <ArrowUpRight className="size-3" />
                  ) : (
                    <ArrowDownLeft className="size-3" />
                  )}
                  {outgoing ? "To" : "From"} ·{" "}
                  <span className="truncate" title={link.type}>
                    {relationshipName(link)}
                  </span>
                </span>
                {other.workspaceName && (
                  <span
                    className="block truncate text-xs text-muted-foreground"
                    title={other.workspaceName}
                  >
                    {other.workspaceName}
                  </span>
                )}
              </span>
              <ChevronRight className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
