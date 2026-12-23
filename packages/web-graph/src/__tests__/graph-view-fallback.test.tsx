import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRAPH_PAYLOAD_KIND, GRAPH_PAYLOAD_VERSION, type GraphPayload } from "../model.ts";
import { GraphView } from "../graph-view.tsx";

/**
 * The readable table is the fallback for "there is nothing to draw on", and
 * jsdom is the environment that matters: it DEFINES `HTMLCanvasElement` and
 * then refuses to give a 2D context, so a check for the class picked the
 * engine path and a consumer's test hit unimplemented canvas APIs instead of
 * the table this exists to give them.
 */
const payload: GraphPayload = {
  kind: GRAPH_PAYLOAD_KIND,
  version: GRAPH_PAYLOAD_VERSION,
  nodes: [
    { id: "n1", labels: ["Movie"], properties: { title: "Metropolis" } },
    { id: "n2", labels: ["Person"], properties: { name: "Fritz Lang" } },
  ],
  edges: [{ id: "e1", source: "n2", target: "n1", type: "DIRECTED" }],
};

let container: HTMLDivElement;
let root: Root;
let priorActEnvironment: unknown;

beforeEach(() => {
  priorActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (priorActEnvironment === undefined) {
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT;
  } else {
    globalThis.IS_REACT_ACT_ENVIRONMENT = priorActEnvironment;
  }
});

describe("GraphView without a usable canvas", () => {
  it("renders the readable table, nodes and relationships both", () => {
    act(() => root.render(<GraphView data={payload} />));

    const tables = container.querySelectorAll("table");
    expect(tables.length).toBe(2);
    expect(container.textContent).toContain("Metropolis");
    expect(container.textContent).toContain("Fritz Lang");
    // The relationship table is what makes the topology readable at all.
    expect(container.textContent).toContain("DIRECTED");
  });

  it("lets a relationship be opened from the table, not only from the canvas", () => {
    // The drawer has handled edges since it was written; only the canvas could
    // reach them. This table IS the accessibility surface, so without a
    // control here a keyboard user could read that a relationship exists and
    // never see one of its properties, while a mouse user clicks the same
    // line and gets all of them.
    act(() => root.render(<GraphView data={payload} />));

    const typeButton = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "DIRECTED",
    );
    expect(typeButton, "no control on the relationship row").toBeTruthy();

    act(() => typeButton!.click());
    // The inspector opens on the relationship and shows what it carries.
    expect(container.textContent).toContain("DIRECTED");
  });

  it("offers no table toggle where there is no canvas to go back to", () => {
    act(() => root.render(<GraphView data={payload} />));
    // The legend chips carry `aria-pressed` too, so this looks for the
    // toggle's own label rather than the attribute.
    const titles = [...container.querySelectorAll("button")].map((b) => b.getAttribute("title"));
    expect(titles).not.toContain("Show the graph");
    expect(titles).not.toContain("Show as a table");
  });
});

it("requests fullscreen from the graph surface and reports a rejected request", async () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "requestFullscreen");
  const request = vi.fn().mockRejectedValue(new Error("Unavailable"));
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
    configurable: true,
    value: request,
  });
  try {
    await act(async () => root.render(<GraphView data={payload} />));
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="Fullscreen"]')!.click(),
    );
    expect(request).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Fullscreen could not open",
    );
    expect(container.querySelector('[title="Zoom to fit"]')).not.toBeNull();
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, "requestFullscreen", original);
    else
      delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown })
        .requestFullscreen;
  }
});

it("keeps the starting point through expansion and filters the inspector and table together", async () => {
  const data = {
    ...payload,
    meta: { expanded: "n1" },
    nodes: [...payload.nodes, { id: "n3", caption: "Archive" }],
    edges: [...payload.edges, { id: "e2", source: "n3", target: "n1", type: "CONTAINS" }],
  };
  const render = (expanded: string) =>
    act(() =>
      root.render(<GraphView variant="full" forceTable data={{ ...data, meta: { expanded } }} />),
    );
  render("n1");
  render("n3");
  const click = (text: string) =>
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((b) => b.textContent?.includes(text))!
        .click(),
    );
  click("Start · Metropolis");
  click("Highlight node");
  expect(container.querySelectorAll("tr[data-highlighted]")).toHaveLength(1);
  expect(container.textContent).toContain("Visible connections · 2");
  const filter = container.querySelector('[aria-label="Filter relationships"]')!;
  await act(async () => {
    filter.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
  });
  await act(async () => {
    Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'))
      .find((el) => el.textContent === "All except Contains")!
      .click();
  });
  expect(container.textContent).toContain("Visible connections · 1");
  expect(container.textContent).not.toContain("Archive");
  click("From · Directed");
  expect(container.querySelector("h2")?.textContent).toBe("Fritz Lang");
  click("Clear highlights");
  expect(container.querySelectorAll("tr[data-highlighted]")).toHaveLength(0);
});

it("previews new links without applying them and navigates the focus history", async () => {
  const add = vi.fn();
  const load = vi.fn(async () => ({
    ...payload,
    legend: { Film: { captionKey: "display" } },
    nodes: [
      ...payload.nodes,
      { id: "n3", labels: ["Film"], properties: { name: "internal", display: "Other film" } },
    ],
    edges: [...payload.edges, { id: "new", source: "n1", target: "n3", type: "INSPIRED" }],
  }));
  act(() => root.render(<GraphView forceTable data={payload} expansionSource={{ load, add }} />));
  const click = (label: string) =>
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((b) => b.textContent === label)!
        .click(),
    );
  click("Metropolis");
  click("Focus");
  click("Fritz Lang");
  click("Focus");
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="Previous focus"]')!.click());
  expect(container.querySelector("h2")?.textContent).toBe("Metropolis");
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[title^="Load this node"]')!.click();
  });
  expect(add).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Other film");
  click("Add selection · 1 new node · 1 link");
  expect(add.mock.calls[0]?.[0].edges.map((e: { id: string }) => e.id)).toEqual(["new"]);
});

it("opens the preview source and explores from the hovered node independently of inspection", async () => {
  const { NodePreview } = await import("../node-preview.tsx");
  const expand = vi.fn(),
    inspect = vi.fn(),
    explore = vi.fn(),
    open = vi.fn(),
    close = vi.fn();
  const node = {
    id: "peer",
    workspaceName: "Project library",
    details: [{ label: "Source", value: "Open", href: "app://peer" }],
  };
  function render(href: string, connectionStartId?: string) {
    act(() =>
      root.render(
        <NodePreview
          onExpand={expand}
          node={{ ...node, details: [{ ...node.details[0], href }] }}
          caption="Cross reference"
          kind="Record"
          options={{ inspect, explore, connectionStartId, resolveAppLink: () => ({ open }) }}
          x={500}
          y={80}
          width={520}
          height={400}
          more
          close={close}
          hold={vi.fn()}
          leave={vi.fn()}
        />,
      ),
    );
  }
  render("app://peer");
  expect(container.textContent).toContain("Project library");
  expect(container.textContent).toContain("More neighbours");
  const button = (name: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === name);
  act(() => button("Expand neighbours")!.click());
  expect(expand).toHaveBeenCalledOnce();
  expect(explore).not.toHaveBeenCalled();
  act(() => button("Find connections")!.click());
  expect(explore).toHaveBeenCalledWith(node);
  expect(inspect).not.toHaveBeenCalled();
  act(() => button("Open")!.click());
  expect(open).toHaveBeenCalledOnce();
  act(() => button("Details")!.click());
  expect(inspect).toHaveBeenCalledWith(node);
  render("javascript:alert(1)");
  expect(button("Open")).toBeUndefined();
  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(close).toHaveBeenCalledTimes(4);
  render("app://peer", "other");
  act(() => button("Use as start")!.click());
  expect(explore).toHaveBeenCalledTimes(2);
  render("app://peer", "peer");
  expect(button("Starting point")?.disabled).toBe(true);
});

it("marks only nodes with known neighbours outside the loaded graph, in both directions", async () => {
  const { moreNeighbours } = await import("../more-neighbours.ts");
  const page = {
    ...payload,
    nodes: [...payload.nodes, { id: "new" }],
    edges: [
      ...payload.edges,
      { id: "in", source: "new", target: "n1" },
      { id: "out", source: "n2", target: "new" },
    ],
  };
  expect([...moreNeighbours(payload)]).toEqual([]);
  expect([...moreNeighbours(payload, page)]).toEqual(["n1", "n2"]);
  expect([...moreNeighbours(page, page)]).toEqual([]);
});

it("keeps hints and workspace positions independent of force pins", async () => {
  const { reconcileGraphModel } = await import("../use-graph-model.ts");
  const { groupWorkspaces } = await import("../workspace-layout.ts");
  const { moreNeighbours } = await import("../more-neighbours.ts");
  const page = {
    ...payload,
    nodes: payload.nodes.map((n, i) => ({
      ...n,
      workspaceName: i ? "Library" : "Archive",
      hasMoreConnections: i === 1,
    })),
  };
  const { model, cache } = reconcileGraphModel(page, new Map());
  expect([...moreNeighbours(page)]).toEqual(["n2"]);
  model.nodes[0].fx = 72;
  model.links[0].source = model.nodes[1];
  const grouped = groupWorkspaces(model);
  expect(grouped.regions.map((r) => r.name)).toEqual(["Archive", "Library"]);
  expect(grouped.model.links[0].source).toBe("n2");
  expect(grouped.model.nodes[0].fx).not.toBe(72);
  expect(model.nodes[0].fx).toBe(72);
  expect(reconcileGraphModel(payload, cache).model.nodes[1].hasMoreConnections).toBeUndefined();
});

it("refreshes a selection made from a layout copy on data changes", async () => {
  const { useGraphViewState } = await import("../use-graph-view-state.ts");
  function Example({ data }: { data: GraphPayload }) {
    const state = useGraphViewState(data, (n) => n.id);
    return (
      <button onClick={() => state.selectNode({ ...data.nodes[0] })}>
        {state.selection.node?.caption}
      </button>
    );
  }
  act(() => root.render(<Example data={payload} />));
  act(() => container.querySelector("button")!.click());
  act(() =>
    root.render(
      <Example data={{ ...payload, nodes: [{ ...payload.nodes[0], caption: "Updated" }] }} />,
    ),
  );
  expect(container.textContent).toBe("Updated");
});

it("opens saved results and lets readers choose an origin without changing the saved graph", async () => {
  const { GraphResultCard } = await import("../assistant-ui/graph-result-card.tsx");
  const open = vi.fn();
  const data = {
    ...payload,
    meta: { expanded: "n2" },
    legend: {},
    truncated: true,
    nodes: payload.nodes.map((n, i) => ({
      ...n,
      labels: ["constructor"],
      workspaceName: i ? "People" : "Movies",
    })),
  };
  await act(async () =>
    root.render(<GraphResultCard payload={data} title="Film credits" args={{}} open={open} />),
  );
  const click = async (text: string) => {
    const button = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(text),
    )!;
    await act(async () => button.click());
  };
  expect(container.textContent).toContain("Partial result");
  await click("Open graph");
  expect(open).toHaveBeenLastCalledWith();
  await click("Find paths");
  expect(open).toHaveBeenLastCalledWith("n2");
  await click("Movies");
  expect(container.querySelector("input")?.value).toBe("Movies");
  expect(container.textContent).toContain("constructor");
  await click("Metropolis");
  expect(open).toHaveBeenLastCalledWith("n1");
  expect(data.meta.expanded).toBe("n2");
});
