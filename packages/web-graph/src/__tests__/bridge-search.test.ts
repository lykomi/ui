import { expect, it, vi } from "vitest";
import { bridgeSearch } from "../bridge-search.ts";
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
