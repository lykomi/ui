import { Fragment, useRef, useEffect } from "react";
import { ArrowLeftRight, LocateFixed, Route, X } from "lucide-react";
import { relationshipName, type GraphNode } from "./model.ts";
import type { tracePath } from "./graph-path.ts";

const action = "shrink-0 rounded-md p-1.5 hover:bg-accent disabled:opacity-40";
export function GraphPathBar({
  actions,
  compact,
  path,
  start,
  end,
  captionOf,
  color,
  inspect,
  swap,
  fit,
  close,
  selected,
  restart,
}: {
  actions?: React.ReactNode;
  compact?: boolean;
  path: ReturnType<typeof tracePath>;
  start?: GraphNode;
  end?: GraphNode;
  captionOf: (n: GraphNode) => string;
  color: (n: GraphNode) => string;
  inspect: (n: GraphNode) => void;
  selected?: GraphNode;
  restart: () => void;
  swap: () => void;
  fit?: () => void;
  close: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = strip.current;
    const current = scroller?.querySelector('[aria-current="step"]');
    if (!scroller || !current) return;
    const viewport = scroller.getBoundingClientRect();
    const step = current.getBoundingClientRect();
    // Reveal the step without scrolling the surrounding graph or page.
    if (step.left < viewport.left) scroller.scrollLeft += step.left - viewport.left;
    else if (step.right > viewport.right) scroller.scrollLeft += step.right - viewport.right;
  }, [selected?.id, start?.id, end?.id]);
  const count = path?.edges.size ?? 0;
  const steps =
    path?.steps ??
    [start, end].flatMap((node) => (node ? [{ node, via: undefined, reverse: false }] : []));
  return (
    <section
      aria-label="Path explorer"
      className="relative flex shrink-0 flex-wrap items-center gap-1 rounded-lg border border-primary/25 bg-primary/5 p-1 pr-9 text-xs"
    >
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-2 font-medium text-primary"
      >
        <Route className="size-4" />
        {!start
          ? "Select a starting node"
          : !end
            ? "Select a destination"
            : !path
              ? "No visible path · check filters or expand"
              : count +
                " " +
                (count === 1 ? "hop" : "hops") +
                (path.structural ? " · includes structure" : "")}
      </span>
      <div ref={strip} className="flex min-w-0 flex-1 basis-52 items-center overflow-x-auto py-0.5">
        {steps.map(({ node, via, reverse }, i) => {
          const label = captionOf(node);
          const relationship = via ? relationshipName(via) : "";
          return (
            <Fragment key={node.id}>
              {via ? (
                <span
                  title={relationship}
                  className="flex shrink-0 items-center gap-1 px-2 font-medium text-muted-foreground"
                >
                  <span className="sr-only">{reverse ? "Incoming " : "Outgoing "}</span>
                  {reverse ? "←" : ""}
                  <span className="max-w-32 truncate">{relationship}</span>
                  {reverse ? "" : "→"}
                </span>
              ) : i > 0 ? (
                <span className="px-2">⋯</span>
              ) : null}
              <button
                type="button"
                title={label}
                aria-current={selected?.id === node.id ? "step" : undefined}
                onClick={() => inspect(node)}
                className="inline-flex max-w-48 shrink-0 items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-medium hover:bg-accent aria-[current=step]:border-primary"
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color(node) }}
                />
                <span className="truncate">{label}</span>
              </button>
            </Fragment>
          );
        })}
      </div>
      {actions}
      {!compact && selected && selected.id !== start?.id && (
        <button type="button" className={action} onClick={restart} title={captionOf(selected)}>
          Start here
        </button>
      )}
      {!compact && start && end && (
        <button
          type="button"
          className={action}
          aria-label="Reverse path"
          title="Reverse path"
          onClick={swap}
        >
          <ArrowLeftRight className="size-4" />
        </button>
      )}
      {!compact && fit && path && (
        <button
          type="button"
          className={action}
          aria-label="Fit path"
          title="Fit path"
          onClick={fit}
        >
          <LocateFixed className="size-4" />
        </button>
      )}
      <button
        type="button"
        className={action + " absolute top-1 right-1"}
        aria-label="Close path"
        title="Close path"
        onClick={close}
      >
        <X className="size-4" />
      </button>
    </section>
  );
}
