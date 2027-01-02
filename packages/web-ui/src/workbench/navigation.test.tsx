import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { ThemeRuntimeProvider } from "../components/theme-runtime-provider.tsx";
import { useSidebarStore } from "../lib/sidebar-store.ts";
import { TooltipProvider } from "../ui/tooltip.tsx";
import { WorkbenchNavigation } from "./navigation.tsx";

vi.mock("../index.ts", async () => ({
  Sidebar: (await import("../components/sidebar.tsx")).Sidebar,
  ThemeToggle: () => null,
  UserMenu: () => null,
}));
vi.mock("../lib/use-new-conversation.ts", () => ({ useNewConversation: () => () => {} }));

it.each([
  { workspace: false, label: "Home", target: "/", callsHome: 1 },
  { workspace: true, label: "All spaces", target: "/spaces", callsHome: 0 },
])(
  "preserves navigation behavior for $label in the compact rail",
  async ({ workspace, label, target, callsHome }) => {
    const priorSidebar = useSidebarStore.getState();
    const priorAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onHome = vi.fn();
    try {
      useSidebarStore.setState({ isOpen: false, isMobileOpen: false });
      await act(async () =>
        root.render(
          <MemoryRouter initialEntries={["/work"]}>
            <ThemeRuntimeProvider layers={[]} mode="light">
              <TooltipProvider>
                <WorkbenchNavigation
                  groups={[]}
                  workspace={workspace}
                  historyOpen={false}
                  onHome={onHome}
                  onNewConversation={() => {}}
                />
              </TooltipProvider>
            </ThemeRuntimeProvider>
          </MemoryRouter>,
        ),
      );
      const link = host.querySelector<HTMLAnchorElement>("[data-navigation-rail] a[aria-label]")!;
      expect(link.getAttribute("aria-label")).toBe(label);
      expect(link.getAttribute("href")).toBe(target);
      expect(link.hasAttribute("data-space-exit")).toBe(workspace);
      await act(async () =>
        link.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }),
        ),
      );
      expect(onHome).not.toHaveBeenCalled();
      await act(async () => link.click());
      expect(onHome).toHaveBeenCalledTimes(callsHome);
      if (!workspace) expect(link.getAttribute("aria-current")).toBe("page");
    } finally {
      await act(async () => root.unmount());
      useSidebarStore.setState(priorSidebar);
      globalThis.IS_REACT_ACT_ENVIRONMENT = priorAct;
      vi.unstubAllGlobals();
      host.remove();
    }
  },
);
