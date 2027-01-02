import { Sidebar } from "../components/sidebar.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { UserMenu } from "../components/user-menu.tsx";
import type { NavGroup } from "../lib/nav-config.ts";
import { useSidebarStore } from "../lib/sidebar-store.ts";
import { NavLink, useLocation } from "react-router";
import { ArrowLeft, House } from "lucide-react";
export function WorkbenchNavigation({
  groups,
  workspace,
  onNewConversation,
  historyOpen,
  onHome,
}: {
  groups: NavGroup[];
  workspace: boolean;
  onNewConversation: () => void;
  historyOpen: boolean;
  onHome: () => void;
}) {
  const closeMobile = useSidebarStore((state) => state.closeMobile);
  const { pathname } = useLocation();
  const isHome = !workspace && !historyOpen && pathname === "/";
  const label = workspace ? "All spaces" : "Home";
  return (
    <div className="relative flex shrink-0">
      <Sidebar
        groups={groups}
        collapsedGroupsOnly
        hideNewConversation
        newConversationLabel="New chat"
        hideFooterActions={workspace}
        onNewConversation={onNewConversation}
        leadingActions={
          <div className="px-1" data-workbench-navigation-actions>
            <NavLink
              to={workspace ? "/spaces" : "/"}
              state={{ preserveActiveChat: true }}
              end
              className="relative flex w-full min-w-0 items-center gap-2 rounded-xl border border-transparent px-3 py-1.5 text-left text-sm text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 focus-visible:outline-2 focus-visible:outline-sidebar-ring aria-[current=page]:bg-sidebar-selected aria-[current=page]:text-sidebar-selected-foreground in-[[data-navigation-rail]]:size-9 in-[[data-navigation-rail]]:justify-center in-[[data-navigation-rail]]:p-0"
              data-space-exit={workspace || undefined}
              aria-label={label}
              aria-current={isHome ? "page" : false}
              onClick={(event) => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                closeMobile();
                if (!workspace) onHome();
              }}
            >
              {workspace ? (
                <ArrowLeft className="size-4 shrink-0" aria-hidden />
              ) : (
                <House className="size-4 shrink-0" aria-hidden />
              )}
              <span className="truncate in-[[data-navigation-rail]]:sr-only" data-action-label>
                {label}
              </span>
            </NavLink>
          </div>
        }
        footer={
          <footer
            className="shrink-0 border-t border-sidebar-border px-2 py-2"
            aria-label="Account and appearance"
          >
            <div className="mt-1 flex min-w-0 items-center justify-between gap-1">
              <UserMenu />
              <ThemeToggle />
            </div>
          </footer>
        }
        collapsedFooter={
          <footer
            className="preview-account-compact flex shrink-0 flex-col items-center border-t border-sidebar-border py-2"
            aria-label="Account and appearance"
          >
            <ThemeToggle />
            <UserMenu />
          </footer>
        }
      />
    </div>
  );
}
