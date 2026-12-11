import { useEffect, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, cn } from "@lykomi/web-primitives";

export const DATA_TABLE_PAGE_OVERFLOW_HEIGHT = 40;
export const DATA_TABLE_PAGE_OVERFLOW_WIDTH = 96;

/**
 * How much of the table may sit past an edge before that edge counts as
 * overflowing, in px.
 *
 * `scrollWidth` and `clientWidth` are rounded separately, and borders drawn on
 * the table's outer edge add to its scrollable width, so a table that fits
 * routinely reports one or two px of "overflow". Treating that as hidden
 * columns offers a "Next columns" button that scrolls by a couple of px and
 * changes nothing a person can see. Every cell keeps its content inside a
 * 12 px inline padding (`px-3`), so a strip narrower than that can hide
 * padding but never content: 8 px stays clear of that padding while sitting
 * well above the rounding and border noise.
 */
const DATA_TABLE_OVERFLOW_TOLERANCE = 8;

/** Discoverable, keyboard-accessible navigation for a table wider than its pane. */
export function DataTableOverflow({
  scroller,
  compact = false,
  stickyTop,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  compact?: boolean;
  stickyTop?: number | string;
}) {
  const [edges, setEdges] = useState({ previous: false, next: false });
  const overflowing = edges.previous || edges.next;
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const read = () => {
      const maximum = Math.max(0, element.scrollWidth - element.clientWidth);
      // `scrollLeft` runs negative in RTL, so its magnitude is the distance
      // from the start edge in either direction.
      const position = Math.abs(element.scrollLeft);
      const next = {
        previous: position > DATA_TABLE_OVERFLOW_TOLERANCE,
        next: position < maximum - DATA_TABLE_OVERFLOW_TOLERANCE,
      };
      setEdges((current) =>
        current.previous === next.previous && current.next === next.next ? current : next,
      );
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    element.addEventListener("scroll", read, { passive: true });
    read();
    return () => {
      observer?.disconnect();
      element.removeEventListener("scroll", read);
    };
  }, [scroller, overflowing]);
  if (!overflowing) return null;
  const move = (direction: number) => {
    const element = scroller.current;
    if (!element) return;
    const sign = getComputedStyle(element).direction === "rtl" ? -1 : 1;
    element.scrollBy({
      left: direction * sign * Math.max(160, element.clientWidth * 0.7),
      behavior:
        !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
    });
  };
  return (
    <div
      data-table-overflow=""
      className={cn(
        "flex shrink-0 items-center gap-2",
        compact ? "justify-end bg-transparent" : "border-t border-border bg-card px-3 py-1",
      )}
      style={
        stickyTop === undefined
          ? undefined
          : {
              position: "sticky",
              top: stickyTop,
              zIndex: 12,
              height: DATA_TABLE_PAGE_OVERFLOW_HEIGHT,
              marginBottom: -DATA_TABLE_PAGE_OVERFLOW_HEIGHT,
              pointerEvents: "none",
            }
      }
    >
      {compact ? (
        <span className="sr-only">Scroll to see more columns</span>
      ) : (
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          Scroll to see more columns
        </span>
      )}
      <div
        className={cn(
          "flex items-center gap-1",
          compact && "pointer-events-auto ml-auto justify-center border-l border-border bg-card",
        )}
        style={compact ? { width: DATA_TABLE_PAGE_OVERFLOW_WIDTH } : undefined}
        role="group"
        aria-label="Scroll table columns"
      >
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "size-8 shrink-0 [@media(pointer:coarse)]:size-11",
            compact && !edges.previous && "opacity-40",
          )}
          aria-label="Previous columns"
          aria-disabled={compact && !edges.previous ? true : undefined}
          tabIndex={compact && !edges.previous ? -1 : undefined}
          disabled={!compact && !edges.previous}
          onClick={() => {
            if (edges.previous) move(-1);
          }}
        >
          <ChevronLeft className="size-4 rtl:rotate-180" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "size-8 shrink-0 [@media(pointer:coarse)]:size-11",
            compact && !edges.next && "opacity-40",
          )}
          aria-label="Next columns"
          aria-disabled={compact && !edges.next ? true : undefined}
          tabIndex={compact && !edges.next ? -1 : undefined}
          disabled={!compact && !edges.next}
          onClick={() => {
            if (edges.next) move(1);
          }}
        >
          <ChevronRight className="size-4 rtl:rotate-180" />
        </Button>
      </div>
    </div>
  );
}
