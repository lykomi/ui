import { GraphDropdown, directions } from "./graph-dropdown.tsx";
import { ArrowLeft, ArrowRight, Crosshair, Layers, Network, GitFork, X } from "lucide-react";
import { cn } from "@lykomi/web-primitives";
import type { Perspective, Direction } from "./exploration.ts";

export function GraphPerspectives({
  perspective,
  change,
  direction,
  orient,
  anchor,
  back,
  forward,
  exit,
  counts,
}: {
  perspective: Perspective;
  change: (next: Perspective) => void;
  direction: Direction;
  orient?: (next: Direction) => void;
  anchor?: string;
  back?: () => void;
  forward?: () => void;
  exit: () => void;
  counts: Record<Perspective, number>;
}) {
  return (
    <>
      <div
        className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5"
        role="group"
        aria-label="Explore relationships"
      >
        {(
          [
            ["all", "All", Layers],
            ["connections", "Connections", Network],
            ["structure", "Structure", GitFork],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={perspective === id}
            onClick={() => change(id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 font-medium transition-colors",
              perspective === id
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
            <span className="text-muted-foreground tabular-nums">{counts[id]}</span>
          </button>
        ))}
      </div>
      {orient && (
        <GraphDropdown
          label="Connection direction"
          value={direction}
          options={directions}
          onChange={orient}
        />
      )}
      {anchor && (
        <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-primary/30 bg-accent px-2 py-1.5 text-accent-foreground">
          <button
            type="button"
            disabled={!back}
            onClick={back}
            aria-label="Previous focus"
            className="disabled:opacity-30"
          >
            <ArrowLeft className="size-4" />
          </button>
          <button
            type="button"
            disabled={!forward}
            onClick={forward}
            aria-label="Next focus"
            className="disabled:opacity-30"
          >
            <ArrowRight className="size-4" />
          </button>
          <Crosshair className="size-3.5" />
          <span className="max-w-48 truncate font-medium" title={anchor}>
            Focus · {anchor}
          </span>
          <button type="button" onClick={exit} aria-label="Exit focus">
            <X className="size-4" />
          </button>
        </div>
      )}
    </>
  );
}
