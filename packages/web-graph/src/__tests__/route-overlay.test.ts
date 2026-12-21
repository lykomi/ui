import { describe, expect, it } from "vitest";
import { routeOverlay } from "../route-overlay.ts";
import { tracePaths } from "../graph-path.ts";
import { relationshipName } from "../model.ts";

describe("route overlay", () => {
  it("keeps unique branches distinct and draws the common segment once in either direction", () => {
    const model = {
      nodes: ["a", "b", "c", "d", "e"].map((id) => ({ id })),
      links: ["ab", "bc", "bd", "ce", "de"].map((id) => ({ id, source: id[0]!, target: id[1]! })),
    };
    const theme = {
      palette: ["blue", "pink", "rose", "amber"],
      foreground: "ink",
      ring: "ring",
      background: "white",
      border: "grey",
      mutedForeground: "grey",
    };
    const overlay = routeOverlay(tracePaths(model, "a", "e"), theme);
    expect(overlay.nodes.size).toBe(5);
    expect(overlay.ink.get("ab")).toBe("ink");
    expect(overlay.ink.get("bc")).not.toBe(overlay.ink.get("bd"));
    expect(routeOverlay(tracePaths(model, "e", "a"), theme).ink).toEqual(overlay.ink);
  });
  it("respects app captions and formats technical names", () => {
    expect(relationshipName({ type: "DEPENDS_ON" })).toBe("Depends on");
    expect(relationshipName({ type: "DEPENDS_ON", caption: "requires approval" })).toBe(
      "requires approval",
    );
  });
});

it("summarises sampled connections without double counting preview edges", async () => {
  const { expansionSummaries } = await import("../more-neighbours.ts");
  const { GRAPH_PAYLOAD_KIND: kind, GRAPH_PAYLOAD_VERSION: version } = await import("../model.ts");
  const base = {
    kind,
    version,
    nodes: [{ id: "a", hasMoreConnections: true, connectionHints: [{ type: "USES", count: 1 }] }],
    edges: [],
  } as const;
  const data = {
    ...base,
    nodes: [...base.nodes].map((n) => ({ ...n, connectionHints: [...n.connectionHints] })),
    edges: [],
  };
  expect(expansionSummaries(data).get("a")).toBe("Known connections · Uses × 1");
  expect(
    expansionSummaries(data, {
      ...data,
      edges: ["b", "c"].map((id) => ({ id, source: id, target: "a", type: "USES" })),
    }).get("a"),
  ).toBe("Known connections · Uses × 2");
});
