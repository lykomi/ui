import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConnectionFinder } from "../connection-finder.tsx";
import { tracePath } from "../graph-path.ts";
import { emptyGraphPayload, type GraphPayload } from "../model.ts";
import type { ConnectionTarget } from "../exploration.ts";

vi.mock("../graph-dropdown.tsx", () => ({ GraphDropdown: () => null }));
const edges = (ids: string[]) =>
  ids.map((id) => ({ id, source: id[0]!, target: id[1]!, type: "REFERENCES" }));
const nodes = [..."abcdef"].map((id) => ({ id }));
const graph = {
  ...emptyGraphPayload(),
  nodes,
  edges: edges(["ab", "cb", "cd", "de", "fe"]),
  meta: { expanded: "f", morePaths: true },
};
it("prefers a specific intermediary over a shared hub on ties", () => {
  const model = { nodes, links: edges(["ab", "bf", "bc", "bd", "ae", "ef"]) };
  expect(tracePath(model, "f", "a")?.steps.map((s) => s.node.id)).toEqual(["f", "e", "a"]);
});
async function withFinder(
  read: NonNullable<ConnectionTarget["loadPath"]>,
  check: (host: HTMLDivElement, choose: ReturnType<typeof vi.fn>) => Promise<void>,
) {
  vi.useFakeTimers();
  const host = document.createElement("div"),
    root = createRoot(host),
    choose = vi.fn(),
    load = vi.fn();
  try {
    const target = { label: "Remote file", load, loadPath: read };
    await act(async () =>
      root.render(
        <ConnectionFinder
          width={800}
          base={{ ...emptyGraphPayload(), nodes: nodes.slice(0, 1) }}
          origin={nodes[0]!}
          source={{ add: vi.fn(), load, lookup: async () => [target] }}
          caption={(n) => n.id}
          kind={() => "File"}
          close={vi.fn()}
          choose={choose}
          changeStart={vi.fn()}
        />,
      ),
    );
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Remote",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(350));
    await press(host, "Remote file");
    await check(host, choose);
    expect(load).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
}
async function press(host: HTMLDivElement, name: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name));
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
it("keeps the target for a deeper request and publishes the first five-hop route", async () => {
  const read = vi.fn(async (_signal: AbortSignal, deeper: boolean): Promise<GraphPayload> =>
    deeper ? graph : { ...emptyGraphPayload(), truncated: true, meta: { maxHops: 5 } },
  );
  await withFinder(read, async (host, choose) => {
    expect(host.textContent).toContain("5 hops");
    await press(host, "Search deeper");
    expect(read.mock.calls.map((c) => c[1])).toEqual([false, true]);
    expect(choose.mock.calls[0]?.[1].edges).toHaveLength(5);
    expect(choose.mock.calls[0]?.[2]).toBeDefined();
  });
});
it("stops a pending search and discards late results", async () => {
  let finish!: (g: GraphPayload) => void;
  await withFinder(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    async (host, choose) => {
      await press(host, "Stop search");
      await act(async () => finish(graph));
      expect(choose).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Search stopped");
    },
  );
});
