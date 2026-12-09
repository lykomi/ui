import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { linkStore } from "@lykomi/agent";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../../lib/app-store.ts";
import { useChatBubbleStore } from "../../lib/chat-bubble-store.ts";
import { useToolPanelStore } from "../../lib/tool-panel-store.ts";
import { TooltipProvider } from "../../ui/tooltip.tsx";
import { ChatContent } from "../assistant-chat.tsx";
import { ChatBubble } from "../chat-bubble.tsx";
import { ToolPanel } from "../tool-panel.tsx";

vi.hoisted(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});

vi.mock("../../lib/use-new-conversation.ts", () => ({
  useNewConversation: () => () => {},
}));

function Chat({
  compact,
  messages,
  isRunning,
}: {
  compact: boolean;
  messages: ThreadMessageLike[];
  isRunning: boolean;
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message) => message,
    isRunning,
    onNew: async () => {},
  });
  return (
    <MemoryRouter>
      <TooltipProvider>
        <AssistantRuntimeProvider runtime={runtime}>
          {compact ? <ChatBubble /> : <ChatContent />}
          <ToolPanel />
        </AssistantRuntimeProvider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: () => {},
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useToolPanelStore.getState().closePanel();
  useToolPanelStore.getState().updateLayout();
  linkStore.getState().clear();
  useChatBubbleStore.getState().close();
  useAppStore.setState({ currentPage: "/" });
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  vi.unstubAllGlobals();
});

function openButtons() {
  return [...container.querySelectorAll("button")].filter(
    (button) => button.textContent === "Open in panel",
  );
}

it.each([
  { compact: false, useOverlay: false },
  { compact: true, useOverlay: false },
  { compact: true, useOverlay: true },
])(
  "opens the selected answer (compact: $compact, overlay: $useOverlay)",
  async ({ compact, useOverlay }) => {
    useToolPanelStore.setState({ useOverlay });
    const href = "document://source-1#page=315";
    const openLink = vi.fn();
    linkStore.getState().setHandler({
      normalizeHref: (value) => value,
      canHandle: (value) => value.startsWith("document://"),
      openLink,
    });
    const details = `**Important** details. [Source](${href}) [Unsafe](javascript:alert%281%29)`;

    if (compact) {
      useAppStore.setState({ currentPage: "/workspace" });
      useChatBubbleStore.getState().open();
    }

    const messages: ThreadMessageLike[] = [
      { id: "question", role: "user", content: "Explain the results" },
      {
        id: "answer",
        role: "assistant",
        content: [
          { type: "text", text: "# Summary" },
          {
            type: "tool-call",
            toolName: "search",
            toolCallId: "search",
            args: {},
            result: "raw result",
          },
          { type: "text", text: details },
        ],
      },
      { id: "later-answer", role: "assistant", content: "Another answer" },
    ];
    await act(async () =>
      root.render(<Chat compact={compact} messages={messages} isRunning={false} />),
    );

    const buttons = openButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.previousElementSibling?.textContent).toBe("Copy");
    expect(useToolPanelStore.getState().isOpen).toBe(false);

    await act(async () => buttons[0]?.click());
    expect(useToolPanelStore.getState()).toMatchObject({
      isOpen: true,
      content: {
        sourceId: "chat-answer:answer",
        type: "markdown",
        content: `# Summary\n\n${details}`,
      },
    });
    expect(useChatBubbleStore.getState().isOpen).toBe(compact && !useOverlay);
    const panel = container.querySelector("[data-tool-panel]");
    expect(panel?.querySelector("h1")?.textContent).toBe("Summary");
    expect(panel?.querySelector("strong")?.textContent).toBe("Important");

    const [source, unsafe] = panel?.querySelectorAll("a") ?? [];
    expect(source?.getAttribute("href")).toBe(href);
    expect(unsafe?.getAttribute("href")).toBe("");
    await act(async () =>
      source?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
    );
    expect(openLink).toHaveBeenCalledWith(href);
  },
);

it.each([
  { content: "Still writing", isRunning: true },
  {
    content: [{ type: "tool-call", toolName: "search", toolCallId: "search", args: {} }] as const,
    isRunning: false,
  },
])(
  "hides the action when the answer is streaming or has no text",
  async ({ content, isRunning }) => {
    await act(async () =>
      root.render(
        <Chat compact={false} messages={[{ role: "assistant", content }]} isRunning={isRunning} />,
      ),
    );
    expect(openButtons()).toHaveLength(0);
  },
);
