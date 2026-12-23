import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { emptyGraphPayload } from "../model.ts";
import { GraphExpand } from "../graph-expand.tsx";
import {
  rememberEvidence,
  changedAnchors,
  useExpansionEvidence,
} from "../use-expansion-evidence.ts";
import { moreNeighbours } from "../more-neighbours.ts";

vi.mock("../graph-dropdown.tsx", () => ({
  directions: [],
  GraphDropdown: ({
    label,
    options,
    onChange,
  }: {
    label: string;
    options: { label: string; value: string }[];
    onChange: (value: string) => void;
  }) => (
    <select aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
const anchor = { id: "a", hasMoreConnections: true };
const base = { ...emptyGraphPayload(), nodes: [anchor, { id: "b" }] };
const page = {
  ...base,
  nodes: [
    anchor,
    { id: "b", labels: ["constructor"], workspaceName: "West" },
    { id: "c", labels: ["Page"], workspaceName: "East" },
  ],
  edges: [
    { id: "1", source: "a", target: "b", type: "LINKS_TO" },
    { id: "2", source: "c", target: "a", type: "CITES" },
  ],
};
it("counts and adds only visible connections across workspaces", async () => {
  const host = document.createElement("div"),
    root = createRoot(host);
  const add = vi.fn(),
    load = vi.fn(async () => page);
  await act(async () =>
    root.render(
      <GraphExpand
        node={anchor}
        base={base}
        source={{ load, add }}
        initial={{ direction: "both", perspective: "connections" }}
        onClose={vi.fn()}
        onAdded={vi.fn()}
      />,
    ),
  );
  const filter = host.querySelector<HTMLSelectElement>('[aria-label="Filter workspaces"]')!;
  expect(filter.textContent).toContain("East · 1");
  expect(host.querySelector('[aria-label="Filter item types"]')?.textContent).toContain(
    "constructor · 1",
  );
  await act(async () => {
    filter.value = "East";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
  });
  Array.from(host.querySelectorAll("button"))
    .find((el) => el.textContent?.includes("Add selection"))!
    .click();
  expect(add.mock.calls[0]?.[0].edges).toEqual([page.edges[1]]);
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
it("retains other branches and reconciles exhausted anchors", () => {
  const known = rememberEvidence(
    { page: emptyGraphPayload(), complete: new Set<string>() },
    page,
    "a",
  );
  const next = rememberEvidence(known, emptyGraphPayload(), "b");
  expect(moreNeighbours({ ...base, nodes: [{ id: "a" }] }, next.page).has("a")).toBe(true);
  expect(rememberEvidence(next, emptyGraphPayload(), "a").page.edges).toHaveLength(0);
  expect(changedAnchors(base, page)).toEqual(["a"]);
});
it("refreshes only affected hints after merging a route", async () => {
  const root = createRoot(document.createElement("div"));
  const source = { load: vi.fn(async () => page), add: vi.fn() };
  let more = new Set<string>();
  function Probe({ merged = false }) {
    const graph = merged ? route : base;
    more = useExpansionEvidence(graph, graph.nodes, source).more;
    return null;
  }
  const route = { ...base, nodes: [{ id: "a" }, { id: "b" }], edges: page.edges.slice(0, 1) };
  await act(async () => root.render(<Probe />));
  expect(source.load).not.toHaveBeenCalled();
  await act(async () => root.render(<Probe merged />));
  expect(source.load).toHaveBeenCalledTimes(1);
  expect(more.has("a")).toBe(true);
  await act(async () => root.unmount());
});
it("invalidates completeness when an incident edge falls out of the cache", () => {
  const known = rememberEvidence(
    { page: emptyGraphPayload(), complete: new Set<string>() },
    page,
    "a",
  );
  const full = {
    ...page,
    edges: Array.from({ length: 2000 }, (_, i) => ({ id: "next" + i, source: "b", target: "c" })),
  };
  const next = rememberEvidence(known, full);
  expect(next.page.edges).toHaveLength(2000);
  expect(next.complete.has("a")).toBe(false);
  expect(rememberEvidence(known, { ...page, truncated: true }, "a").complete.has("a")).toBe(false);
});
