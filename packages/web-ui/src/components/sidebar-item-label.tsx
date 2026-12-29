import { useEffect, useRef, type PointerEvent } from "react";
import { cn } from "@lykomi/web-primitives";

export function SidebarItemLabel({ label, className }: { label: string; className?: string }) {
  return (
    <span data-sidebar-item-label className={cn("truncate", className)}>
      {label}
    </span>
  );
}

export function useSidebarItemLabelTooltip() {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function onPointerOver(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch" || !(event.target instanceof HTMLElement)) return;
    const label = event.target.closest<HTMLElement>("[data-sidebar-item-label]");
    if (!label || relatedInsideLabel(event, label)) return;
    stop.current?.();

    const updateTitle = () => {
      const title = label.scrollWidth > label.clientWidth ? label.textContent : null;
      if (label.getAttribute("title") === title) return;
      if (title) label.title = title;
      else label.removeAttribute("title");
    };
    updateTitle();
    // Track only the hovered label, including when the row reveals its actions.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateTitle);
    observer?.observe(label);
    stop.current = () => {
      observer?.disconnect();
      label.removeAttribute("title");
    };
  }

  function onPointerOut(event: PointerEvent<HTMLElement>) {
    if (!(event.target instanceof HTMLElement)) return;
    const label = event.target.closest<HTMLElement>("[data-sidebar-item-label]");
    if (!label || relatedInsideLabel(event, label)) return;
    stop.current?.();
    stop.current = null;
  }

  return { onPointerOver, onPointerOut };
}

function relatedInsideLabel(event: PointerEvent<HTMLElement>, label: HTMLElement): boolean {
  return event.relatedTarget instanceof Node && label.contains(event.relatedTarget);
}
