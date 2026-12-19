import { expect, it } from "vitest";
import { expansionSlice, project } from "../exploration.ts";
import { GRAPH_PAYLOAD_KIND, GRAPH_PAYLOAD_VERSION, type GraphPayload } from "../model.ts";
const data: GraphPayload = {
  kind: GRAPH_PAYLOAD_KIND,
  version: GRAPH_PAYLOAD_VERSION,
  nodes: ["a", "b", "c", "d"].map((id) => ({ id })),
  edges: [
    { id: "1", source: "a", target: "b", type: "HAS_CHILD" },
    { id: "2", source: "b", target: "c", type: "LINK" },
    { id: "3", source: "c", target: "b", type: "LINK" },
    { id: "4", source: "c", target: "d", type: "LINK" },
  ],
};
it("focus keeps its anchor, excludes second hops and respects direction", () => {
  const view = project(data, "a", "b", { perspective: "connections", direction: "incoming" }, "");
  expect(view.nodes.map((n) => n.id)).toEqual(["b", "c"]);
  expect(view.edges.map((e) => e.id)).toEqual(["3"]);
  expect(
    project(data, "a", "b", { perspective: "structure", direction: "outgoing" }, "").nodes,
  ).toEqual([{ id: "b" }]);
});
it("adds only selected new direct edges including edges between existing nodes", () => {
  const base = { ...data, edges: data.edges.slice(1, 2) };
  const selected = expansionSlice(
    data,
    base,
    "b",
    { perspective: "all", direction: "both" },
    new Set(["2", "3", "4"]),
  );
  expect(selected.edges.map((e) => e.id)).toEqual(["3"]);
  expect(selected.nodes.map((n) => n.id)).toEqual(["b", "c"]);
});
