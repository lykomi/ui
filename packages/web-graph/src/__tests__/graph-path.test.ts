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
