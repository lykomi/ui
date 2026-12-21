import { expect, it, vi } from "vitest";
import { bridgeSearch, startBridge } from "../bridge-search.ts";
import { emptyGraphPayload } from "../model.ts";
import { moreNeighbours, expansionSummaries } from "../more-neighbours.ts";

function drawing(...links: string[]) {
  return {
    ...emptyGraphPayload(),
    nodes: [...new Set(links.join(""))].map((id) => ({ id })),
    edges: links.map((id) => ({ id, source: id[0]!, target: id[1]!, type: "USES" })),
  };
}

it.each([
  ["a", "d", "cd"],
  ["d", "a", "ba"],
])("joins an admitted narrow branch from %s to %s", async (from, to, branch) => {
  const first = vi.fn();
  const load = vi.fn().mockResolvedValue(drawing("bc", "ce"));
  const result = await bridgeSearch(
    drawing("ba", "cd"),
    drawing(branch!),
    from!,
    to!,
    { load, add: vi.fn() },
    new AbortController().signal,
    first,
  );
  expect(result?.edges.map((e) => e.id).sort()).toEqual(["ba", "bc", "cd"]);
  expect(result?.meta?.morePaths).toBe(true);
  expect(first).not.toHaveBeenCalled();
});
it("falls through on a miss and skips high-degree targets", async () => {
  const first = vi.fn().mockResolvedValue(null);
  const load = vi.fn().mockRejectedValue(new Error());
  for (const goal of [drawing("cd"), drawing("cd", "de")])
    await bridgeSearch(
      drawing("ba", "cd"),
      goal,
      "a",
      "d",
      { load, add: vi.fn() },
      new AbortController().signal,
      first,
    );
  expect(first).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenCalledTimes(1);
});
it("counts a new edge between existing nodes in both directions once", () => {
  const base = drawing("ab", "bc"),
    page = drawing("ab", "ac", "ac");
  expect([...moreNeighbours(base, page)]).toEqual(["a", "c"]);
  expect(expansionSummaries(base, page).get("c")).toContain("× 1");
});

it("starts a single workspace crossing before a wide destination resolves", async () => {
  const base = drawing("ab", "fa", "ag");
  const graph = {
    ...base,
    nodes: base.nodes.map((n) =>
      n.id === "b" ? { ...n, properties: { sourceWorkspaceId: "other" } } : n,
    ),
  };
  const source = { add: vi.fn(), load: vi.fn().mockResolvedValue(drawing("cb", "hb")) };
  const signal = new AbortController().signal;
  expect(startBridge(base, "a", source, signal)).toBeUndefined();
  const pending = startBridge(graph, "a", source, signal);
  expect(source.load).toHaveBeenCalledTimes(1);
  const first = vi.fn();
  const result = await bridgeSearch(
    drawing("ab", "fa", "ag", "cd", "hd", "id"),
    drawing("cd", "hd", "id"),
    "a",
    "d",
    source,
    signal,
    first,
    pending,
  );
  expect(result?.edges).toHaveLength(5);
  expect(first).not.toHaveBeenCalled();
  expect(source.load).toHaveBeenCalledTimes(1);
});

it.each(["a", "d"])(
  "finds a unique crossing with fully annotated local neighbours from %s",
  async (from) => {
    const base = drawing("ab", "af", "ag", "bc", "cd", "hd", "id");
    const page = (...links: string[]) => {
      const graph = drawing(...links);
      return {
        ...graph,
        nodes: graph.nodes.map((n) => ({
          ...n,
          properties: { sourceWorkspaceId: "afgchi".includes(n.id) ? "local" : "other" },
        })),
      };
    };
    const start = page("ab", "af", "ag");
    const end = page("cd", "hd", "id");
    const signal = new AbortController().signal;
    const source = { add: vi.fn(), load: vi.fn().mockResolvedValue(page("bc")) };
    const pending = startBridge(from === "a" ? start : end, from, source, signal);
    const first = vi.fn();
    const hit = await bridgeSearch(
      base,
      from === "a" ? end : start,
      from,
      from === "a" ? "d" : "a",
      source,
      signal,
      first,
      pending,
    );
    expect(hit?.edges.map((e) => e.id).sort()).toEqual(["ab", "bc", "cd"]);
    expect(source.load).toHaveBeenCalledTimes(1);
    expect(source.load.mock.calls[0]?.[0].id).toBe("b");
    expect(first).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "prioritizes the distinct branch across multiple workspaces (reverse %s)",
  async (reverse) => {
    const graph = drawing("ax", "ay", "ab");
    const nodes = graph.nodes.map((n) =>
      ["x", "b"].includes(n.id) ? { ...n, properties: { sourceWorkspaceId: n.id } } : n,
    );
    const edges = graph.edges.map((e) => ({
      ...e,
      type: e.target === "b" ? "FOLLOWS" : "MENTIONS",
      ...(reverse ? { source: e.target, target: e.source } : {}),
    }));
    const load = vi.fn().mockResolvedValue(null);
    const signal = new AbortController().signal;
    await startBridge({ ...graph, nodes, edges }, "a", { load, add: vi.fn() }, signal);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0]?.[0].id).toBe("b");
    expect(
      startBridge(
        { ...graph, nodes, edges: edges.filter((e) => e.id !== "ay") },
        "a",
        { load, add: vi.fn() },
        signal,
      ),
    ).toBeUndefined();
  },
);

it("paints only admitted spokes on both sides, excluding structure", async () => {
  const { frontier } = await import("../bridge-search.ts");
  const g = drawing("ab", "ca", "bd", "ae", "aa");
  g.edges[3]!.type = "HAS_CHILD";
  const branch = frontier(g, "a");
  expect([...branch.nodes]).toEqual(["a", "b", "c"]);
  expect([...branch.edges]).toEqual(["ab", "ca"]);
});

it("counts distinct neighbours and workspaces across preview directions", () => {
  const g = drawing("ab", "ba", "ca");
  const preview = { ...g, nodes: g.nodes.map((n) => ({ ...n, workspaceName: "Design" })) };
  expect(expansionSummaries(drawing("ad"), preview).get("a")).toContain(
    "2 connected items · 1 workspace",
  );
});
