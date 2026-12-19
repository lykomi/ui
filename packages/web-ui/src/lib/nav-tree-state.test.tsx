import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useTreeExpanded } from "./nav-tree-state.ts";

it("updates both copies of a branch without rendering unrelated folders", async () => {
  const renders = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  function Folder({ to }: { to: string }) {
    const [open, toggle] = useTreeExpanded(to, false);
    renders(to);
    return (
      <button aria-expanded={open} onClick={() => toggle(!open)}>
        {to}
      </button>
    );
  }
  const tree = (target: string) => (
    <>
      <Folder to="/one" />
      <Folder to={target} />
      <Folder to="/two" />
    </>
  );
  try {
    await act(async () => root.render(tree("/one")));
    const buttons = host.querySelectorAll("button");
    renders.mockClear();
    await act(async () => buttons[0].click());
    expect(renders).not.toHaveBeenCalledWith("/two");
    expect([...buttons].map((b) => b.ariaExpanded)).toEqual(["true", "true", "false"]);
    await act(async () => root.render(tree("/two")));
    renders.mockClear();
    await act(async () => buttons[2].click());
    expect(renders).not.toHaveBeenCalledWith("/one");
    expect(buttons[1].ariaExpanded).toBe("true");
  } finally {
    await act(async () => root.unmount());
  }
});
