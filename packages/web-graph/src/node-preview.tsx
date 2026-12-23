import { WorkspaceCrumb } from "./workspace-crumb.tsx";
import type { GraphWorkspaceResolver } from "./view-settings.ts";
import { useEffect } from "react";
import { Network, ArrowUpRight } from "lucide-react";
import { graphLink, type GraphLinkResolver } from "./graph-links.ts";
import type { GraphNode } from "./model.ts";

export interface PreviewOptions {
  workspaceForNode?: GraphWorkspaceResolver;
  resolveAppLink?: GraphLinkResolver;
  connectionStartId?: string;
  explore: (node: GraphNode) => void;
  inspect: (node: GraphNode) => void;
}
export function NodePreview({
  node,
  caption,
  kind,
  options,
  gap = 0,
  x,
  y,
  width,
  height,
  insetTop = 0,
  onExpand,
  more,
  summary,
  close,
  hold,
  leave,
}: {
  node: GraphNode;
  caption: string;
  kind: string;
  options: PreviewOptions;
  gap?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  insetTop?: number;
  onExpand?: () => void;
  summary?: string;
  more: boolean;
  close: () => void;
  hold: () => void;
  leave: () => void;
}) {
  const link = node.details?.map((d) => graphLink(d.href, options.resolveAppLink)).find(Boolean);
  const detail = node.details?.find((d) => !d.href && d.value && d.value !== caption);
  const w = Math.min(320, width - 16);
  const above = y - insetTop > height - y;
  const space = Math.max(0, (above ? y - insetTop : height - y) - gap - 8);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);
  const button =
    "inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium hover:bg-accent";
  return (
    <section
      aria-label="Node preview"
      onPointerEnter={hold}
      onPointerLeave={(e) => {
        if (!e.currentTarget.contains(document.activeElement)) leave();
      }}
      onFocus={hold}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) leave();
      }}
      className="absolute z-10 overflow-y-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
      style={{
        width: w,
        maxHeight: space,
        left: Math.max(8, Math.min(x - w / 2, width - w - 8)),
        ...(above ? { bottom: height - y + gap } : { top: y + gap }),
      }}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <WorkspaceCrumb node={node} resolve={options.workspaceForNode} />
        <span className="truncate font-semibold [&:not(:first-child)]:before:mr-2 [&:not(:first-child)]:before:content-['›']">
          {kind}
        </span>
      </div>
      <div className="mt-1 line-clamp-3 break-words text-sm font-semibold">{caption}</div>
      {detail && (
        <p className="mt-1 line-clamp-2 break-words text-xs text-muted-foreground">
          {detail.label} · {detail.value}
        </p>
      )}
      {more && (
        <p className="mt-1 text-xs text-muted-foreground">
          {summary ?? "More neighbours available to expand"}
        </p>
      )}
      <div
        className={`mt-3 grid auto-rows-fr gap-1.5 ${w >= 276 ? "grid-cols-2 [&>:last-child:nth-child(odd)]:col-span-2" : ""}`}
      >
        {onExpand && (
          <button type="button" className={button} onClick={onExpand}>
            Expand neighbours
          </button>
        )}
        <button
          type="button"
          disabled={options.connectionStartId === node.id}
          className="inline-flex items-center justify-center gap-1 rounded-md border border-transparent bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-60"
          onClick={() => {
            close();
            options.explore(node);
          }}
        >
          {w >= 276 && <Network aria-hidden className="size-3.5 shrink-0" />}
          {options.connectionStartId === undefined
            ? "Find connections"
            : options.connectionStartId === node.id
              ? "Starting point"
              : "Use as start"}
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            close();
            options.inspect(node);
          }}
        >
          Details
        </button>
        {link &&
          (link.external ? (
            <a
              className={button}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={close}
            >
              Open
              {w >= 276 && <ArrowUpRight className="size-3.5" />}
            </a>
          ) : (
            <button
              type="button"
              className={button}
              onClick={() => {
                close();
                link.open?.();
              }}
            >
              Open
              {w >= 276 && <ArrowUpRight className="size-3.5" />}
            </button>
          ))}
      </div>
    </section>
  );
}
