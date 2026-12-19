import { it, expect } from "vitest";
import { tracePath } from "../graph-path.ts";
const nodes = ["a", "b", "c", "d", "constructor"].map((id) => ({ id }));
const links = [
  { id: "folder", source: "a", target: "c", type: "HAS_CHILD" },
  { id: "back", source: nodes[1]!, target: nodes[0]!, type: "REFERS_TO" },
  { id: "forward", source: "b", target: "c", type: "CITES" },
  { id: "cycle", source: "c", target: "b", type: "OTHER" },
  { id: "self", source: "a", target: "a", type: "SELF" },
  { id: "parent", source: "c", target: "constructor", emphasis: "muted" as const },
];
it("prefers visible knowledge paths over structural shortcuts with resolved engine endpoints", () => {
  const p = tracePath({ nodes, links }, "a", "c")!;
  expect([...p.edges]).toEqual(["back", "forward"]);
  expect(p.steps.map((s) => s.reverse)).toEqual([undefined, true, false]);
  expect(p.structural).toBe(false);
});
it("marks structure and ignores dangling endpoints, cycles and disconnected nodes", () => {
  const visible = nodes.filter((n) => n.id !== "b");
  const p = tracePath({ nodes: visible, links }, "a", "constructor")!;
  expect([...p.edges]).toEqual(["folder", "parent"]);
  expect(p.structural).toBe(true);
  expect(tracePath({ nodes, links }, "a", "d")).toBeUndefined();
  expect(tracePath({ nodes: visible, links }, "a", "b")).toBeUndefined();
});

import { tracePaths } from "../graph-path.ts";
import { connectionSlice, discover } from "../connection-search.ts";
import { GRAPH_PAYLOAD_KIND, GRAPH_PAYLOAD_VERSION, type GraphPayload } from "../model.ts";
import { pathSnapshot } from "../path-cards.tsx";
import { vi } from "vitest";

it("keeps distinct parallel routes, prioritizes semantic paths and excludes cycles", () => {
  const paths = tracePaths({ nodes, links }, "a", "c");
  expect(paths.map((p) => [...p.edges])).toEqual([
    ["back", "forward"],
    ["back", "cycle"],
    ["folder"],
  ]);
  expect(paths.map((p) => p.structural)).toEqual([false, false, true]);
  const reversed = tracePaths({ nodes, links }, "c", "a");
  expect(reversed.map((p) => p.key).sort()).toEqual(paths.map((p) => p.key).sort());
  expect(paths.every((p) => p.nodes.size === p.steps.length)).toBe(true);
});

const base: GraphPayload = {
  kind: GRAPH_PAYLOAD_KIND,
  version: GRAPH_PAYLOAD_VERSION,
  nodes: [{ id: "a" }, { id: "x" }],
  edges: [],
};
const leg = (start: string, end: string): GraphPayload => ({
  ...base,
  nodes: [{ id: start }, { id: end }],
  edges: [{ id: start + end, type: "CITES", source: start, target: end }],
});
it("joins two fresh neighbourhoods and commits only their connecting slice", async () => {
  const load = vi.fn(async () => leg("a", "b"));
  const { graph } = await discover(
    base,
    { id: "a" },
    { load, add: vi.fn() },
    new AbortController().signal,
    { ...leg("c", "b"), meta: { expanded: "c" } },
  );
  expect(load).toHaveBeenCalledTimes(1);
  const slice = connectionSlice(graph, "a", "c")!;
  expect(slice.nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
  expect(slice.edges.map((e) => e.id)).toEqual(["ab", "cb"]);
});
it("limits remote fanout, skips structure, respects abort and isolates unreachable nodes", async () => {
  const refs = Array.from({ length: 15 }, (_, i) => ({ id: String(i) }));
  const seed = {
    ...base,
    nodes: [...base.nodes, ...refs],
    edges: refs.map((n) => ({
      id: n.id,
      type: n.id === "0" ? "HAS_CHILD" : "LINK",
      source: "a",
      target: n.id,
    })),
  };
  const load = vi.fn(async (n: { id: string }) => (n.id === "a" ? seed : leg(n.id, "dest")));
  const ctrl = new AbortController();
  const result = await discover(base, { id: "a" }, { load, add: vi.fn() }, ctrl.signal);
  expect(result.partial).toBe(true);
  expect(load).toHaveBeenCalledTimes(13);
  expect(result.graph.nodes.map((n) => n.id)).not.toContain("0");
  expect(result.graph.nodes.map((n) => n.id)).not.toContain("x");
  ctrl.abort();
  await discover(seed, { id: "a" }, { load, add: vi.fn() }, ctrl.signal);
  expect(load).toHaveBeenCalledTimes(13);
});
it("captures only path facts with correct orientation for chat", () => {
  const route = tracePath({ nodes, links }, "a", "c")!;
  const snapshot = pathSnapshot(
    route,
    (n) => n.id.toUpperCase(),
    () => "Doc",
  )!;
  expect(snapshot.steps.map((s) => s.direction)).toEqual([
    undefined,
    "current to previous",
    "previous to current",
  ]);
  expect(JSON.stringify(snapshot)).not.toContain("properties");
});
