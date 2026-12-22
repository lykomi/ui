import { expect, it } from "vitest";
import { entryHierarchy, HIERARCHY_LEVEL_DISTANCE } from "../entry-hierarchy.ts";
import type { EngineLink, EngineNode } from "../use-graph-model.ts";

it.each(["x", "y"] as const)("ranks a mixed-direction cycle from the entry along %s", (axis) => {
  const [start, incoming, outgoing, far] = ["start", "incoming", "outgoing", "far"].map(
    (id): EngineNode => ({ id, labels: [], properties: {} }),
  ) as [EngineNode, EngineNode, EngineNode, EngineNode];
  const nodes = [outgoing, far, incoming, start];
  const links: EngineLink[] = [
    { id: "1", source: incoming, target: start, type: "LINKS_TO" },
    { id: "2", source: start.id, target: outgoing.id, type: "LINKS_TO" },
    { id: "3", source: far, target: incoming, type: "LINKS_TO" },
    { id: "4", source: outgoing, target: far, type: "LINKS_TO" },
    { id: "5", source: far, target: outgoing, type: "LINKS_TO" },
  ];

  const align = entryHierarchy({ nodes, links }, start.id, axis)!;
  align();
  expect([start, incoming, outgoing, far].map((node) => node[axis])).toEqual([
    -HIERARCHY_LEVEL_DISTANCE,
    0,
    0,
    HIERARCHY_LEVEL_DISTANCE,
  ]);
  expect(links[0]).toMatchObject({ source: { id: incoming.id }, target: { id: start.id } });
  incoming[axis === "x" ? "fx" : "fy"] = 20;
  incoming[axis] = 20;
  align();
  expect(incoming[axis]).toBe(20);
});
