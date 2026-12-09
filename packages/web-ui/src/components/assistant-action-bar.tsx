import { ActionBarPrimitive, MessagePrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { Check, Copy, PanelRight, RefreshCw } from "lucide-react";
import { cn } from "@lykomi/web-primitives";
import { useChatBubbleStore } from "../lib/chat-bubble-store.ts";
import { useToolPanelStore } from "../lib/tool-panel-store.ts";
import { TooltipIconButton } from "./tooltip-icon-button.tsx";

export function AssistantActionBar({ compact = false }: { compact?: boolean }) {
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);
  const hasText = useAuiState((s) =>
    s.message.parts.some((part) => part.type === "text" && part.text.trim().length > 0),
  );
  const buttonSize = compact ? "size-7" : undefined;
  const iconSize = compact ? "size-3" : "size-4";

  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      className={cn(
        "pointer-events-none flex shrink-0 items-center gap-1 opacity-0 transition-opacity",
        "group-hover:pointer-events-auto group-hover:opacity-100",
        "group-focus-within:pointer-events-auto group-focus-within:opacity-100",
        "[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
        !compact && "-ml-2",
      )}
    >
      <ActionBarPrimitive.Copy asChild>
        <TooltipIconButton tooltip="Copy" className={buttonSize}>
          <MessagePrimitive.If copied={false}>
            <Copy className={iconSize} />
          </MessagePrimitive.If>
          <MessagePrimitive.If copied>
            <Check className={cn(iconSize, "text-primary")} />
          </MessagePrimitive.If>
        </TooltipIconButton>
      </ActionBarPrimitive.Copy>
      {hasText && (
        <TooltipIconButton
          type="button"
          tooltip="Open in panel"
          className={buttonSize}
          onClick={() => {
            useToolPanelStore.getState().openPanel({
              sourceId: `chat-answer:${messageId}`,
              title: "Chat answer",
              type: "markdown",
              content: aui.message.getCopyText(),
            });
            const { useOverlay, isWindowHosted } = useToolPanelStore.getState();
            if (compact && useOverlay && !isWindowHosted) useChatBubbleStore.getState().close();
          }}
        >
          <PanelRight className={iconSize} />
        </TooltipIconButton>
      )}
      <ActionBarPrimitive.Reload asChild>
        <TooltipIconButton tooltip={compact ? "Retry" : "Refresh"} className={buttonSize}>
          <RefreshCw className={iconSize} />
        </TooltipIconButton>
      </ActionBarPrimitive.Reload>
    </ActionBarPrimitive.Root>
  );
}
