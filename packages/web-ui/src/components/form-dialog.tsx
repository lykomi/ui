import type { ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.tsx";
import { cn } from "@lykomi/web-primitives";

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  contentClassName,
  bodyClassName,
  size = "md",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  contentClassName?: string;
  bodyClassName?: string;
  size?: "sm" | "md" | "lg" | "xl" | "2xl";
}) {
  const sizeClassName = {
    sm: "max-w-sm",
    md: "max-w-lg",
    lg: "max-w-xl",
    xl: "max-w-2xl",
    "2xl": "max-w-3xl",
  }[size];

  const hasBody = children != null;
  // The frame is bounded by the viewport (see DialogContent). Only the body
  // scrolls, so the title and the actions stay visible however long the
  // content gets. Literal class strings keep them visible to Tailwind.
  const rowsClassName = hasBody
    ? footer
      ? "grid-rows-[auto_minmax(0,1fr)_auto]"
      : "grid-rows-[auto_minmax(0,1fr)]"
    : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "min-w-0 grid-cols-[minmax(0,1fr)] gap-6 overflow-hidden",
          rowsClassName,
          sizeClassName,
          contentClassName,
        )}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={description ? undefined : "sr-only"}>
            {description ?? "Complete the form below."}
          </DialogDescription>
        </DialogHeader>
        {hasBody ? (
          // A scrolling box clips on both axes, so a control at its edge
          // (a radio, a checkbox, an input's focus ring) would lose its
          // outer pixels. The gutter gives them room; the negative margin
          // keeps the content aligned with the title and the actions.
          <div
            data-slot="form-dialog-body"
            className={cn(
              "-m-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain p-1",
              bodyClassName,
            )}
          >
            {children}
          </div>
        ) : null}
        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}
