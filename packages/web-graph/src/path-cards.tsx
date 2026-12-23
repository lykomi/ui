import { Fragment, useRef, useEffect } from "react";
import { ArrowRight, ArrowLeft, ArrowUp, ArrowDown } from "lucide-react";
import { relationshipName, edgeCaption, type GraphNode } from "./model.ts";
import { isStructure } from "./exploration.ts";
import type { RoutePath } from "./graph-path.ts";

export function pathSnapshot(
  path: RoutePath,
  caption: (node: GraphNode) => string,
  kind: (node: GraphNode) => string,
) {
  // The host serializes this independently from the user's composer draft.
  // Never send properties, URLs, internal IDs or arbitrary metadata.
  const steps = path.steps.map(({ node, via, reverse }) => ({
    name: caption(node).slice(0, 240),
    kind: kind(node).slice(0, 64),
    ...(via
      ? {
          relationship: edgeCaption(via).slice(0, 96),
          direction: reverse ? "current to previous" : "previous to current",
          structure: isStructure(via),
        }
      : {}),
  }));
  const snapshot = { kind: "graphPath", steps };
  return JSON.stringify(snapshot).length <= 8000 ? snapshot : undefined;
}

export function PathCards({
  path,
  caption,
  kind,
  color,
  inspect,
  selected,
  inset,
}: {
  path: RoutePath;
  caption: (n: GraphNode) => string;
  kind: (n: GraphNode) => string;
  color: (n: GraphNode) => string;
  inspect: (n: GraphNode) => void;
  selected?: string;
  inset: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current
      ?.querySelector('[aria-current="step"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, inset, path.key]);
  return (
    <div
      ref={ref}
      role="region"
      aria-label="Path cards"
      style={{ right: inset }}
      className="@container pointer-events-auto absolute inset-y-0 left-0 overflow-auto bg-muted/30"
    >
      <div className="flex min-h-full min-w-full flex-col items-center justify-center p-5 @[52rem]:w-max @[52rem]:flex-row">
        {path.steps.map(({ node, via, reverse }, i) => (
          <Fragment key={node.id}>
            {via && (
              <div className="flex shrink-0 flex-col items-center gap-1 px-2 py-2 text-center text-xs text-muted-foreground">
                <span className="max-w-36 break-words font-medium">{relationshipName(via)}</span>
                <span className="sr-only">{reverse ? "Incoming" : "Outgoing"}</span>
                <span className="hidden text-primary @[52rem]:block">
                  {reverse ? <ArrowLeft /> : <ArrowRight />}
                </span>
                <span className="text-primary @[52rem]:hidden">
                  {reverse ? <ArrowUp /> : <ArrowDown />}
                </span>
                {isStructure(via) && <span>Structure</span>}
              </div>
            )}
            <button
              type="button"
              aria-current={node.id === selected ? "step" : undefined}
              onClick={() => inspect(node)}
              className="group flex w-full max-w-sm shrink-0 flex-col gap-3 rounded-xl border border-border bg-background p-4 text-left shadow-sm hover:border-primary focus-visible:ring-2 focus-visible:ring-ring aria-[current=step]:border-primary aria-[current=step]:ring-2 aria-[current=step]:ring-primary/20 @[52rem]:w-52"
            >
              <span className="flex w-full items-center gap-2 text-xs font-medium text-muted-foreground">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color(node) }}
                />
                <span className="break-all">
                  {kind(node)}
                  {node.workspaceName && " · " + node.workspaceName}
                </span>
                <span className="ml-auto tabular-nums">
                  {i + 1}/{path.steps.length}
                </span>
              </span>
              <span className="w-full break-words text-sm font-semibold leading-snug">
                {caption(node)}
              </span>
              <span className="text-xs text-primary">
                {i === 0 ? "Start" : i === path.steps.length - 1 ? "Destination" : "Via"}
              </span>
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
