import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GRAPH_PAYLOAD_KIND,
  GRAPH_PAYLOAD_VERSION,
  mergeGraphPayloads,
  type GraphPayload,
} from "../model.ts";
import { graphWorkspaceStore } from "../graph-workspace.ts";
import { GRAPH_CLIENT_TOOLS } from "../assistant-ui/graph-client-tools.ts";
import { useExpansionEvidence } from "../use-expansion-evidence.ts";
import { graphViewSummary } from "../graph-view-summary.ts";
import { GraphView, type GraphViewHandle } from "../graph-view.tsx";

/**
 * The handle is the AGENT's view of the graph, and it has one contract: what
 * it reports is what the user can see. jsdom takes the table path, which is
 * fine — the handle is installed either way, and the filtering it reports on
 * happens above the renderer.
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
const handle = createRef<GraphViewHandle>();

const hideLabel = (label: string) => {
  const chip = [...container.querySelectorAll("button")].find(
    (b) => b.getAttribute("title") === `Hide ${label}`,
  );
  expect(chip, `no legend chip for ${label}`).toBeTruthy();
  act(() => chip!.click());
};

beforeEach(() => {
  priorActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<GraphView data={payload} handleRef={handle} />));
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

describe("GraphViewHandle", () => {
  it("filters the open drawing through chat and resets only its view", async () => {
    const connected = handle.current!;
    const graph = {
      ...payload,
      meta: { expanded: "n1" },
      legend: { Person: { name: "Director" } },
    };
    act(() => root.render(<GraphView key="filter" data={graph} handleRef={handle} forceTable />));
    const live = handle.current!;
    graphWorkspaceStore.getState().connect(live, "Film graph", graph);
    const filter = GRAPH_CLIENT_TOOLS.find((tool) => tool.name === "graph_filter")!;
    try {
      await act(async () => {
        expect(
          JSON.parse(await filter.execute('{"relationship":"Directed","direction":"incoming"}')),
        ).toEqual({ applied: { relationship: "Directed", direction: "incoming" } });
      });
      expect(live.getViewState().edges.map((edge) => edge.id)).toEqual(["e1"]);
      await act(async () => {
        await filter.execute('{"nodeTypes":["Director"]}');
      });
      expect(live.getViewState().nodes.map((node) => node.id)).toEqual(["n2"]);
      expect(JSON.parse(await filter.execute('{"nodeTypes":["Unknown"]}'))).toHaveProperty("error");
      await act(async () => {
        await filter.execute('{"reset":true}');
      });
      expect(live.getViewState().nodes).toHaveLength(2);
      expect(handle.current).toBe(live);
    } finally {
      graphWorkspaceStore.getState().disconnect(live);
    }
    expect(handle.current).not.toBe(connected);
  });

  it("publishes positive background hints for 100 nodes in bounded batches", async () => {
    vi.useFakeTimers();
    try {
      const nodes = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
      const graph = { ...payload, nodes, edges: [] };
      const hints = vi.fn(async (batch: typeof nodes) => batch.map(({ id }) => ({ id })));
      function HintCount() {
        const { more } = useExpansionEvidence(graph, nodes, source);
        return <span>{more.size}</span>;
      }
      const source = { hints, load: async () => null, add: () => undefined };
      act(() => root.render(<HintCount />));
      expect(container.textContent).toBe("0");
      expect(hints).not.toHaveBeenCalled();
      await act(async () => vi.runAllTimersAsync());
      expect(container.textContent).toBe("100");
      expect(hints.mock.calls.map(([batch]) => batch.length)).toEqual([
        12, 12, 12, 12, 12, 12, 12, 12, 4,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("probes only retained nodes and accounts for their already loaded edges", async () => {
    vi.useFakeTimers();
    try {
      const graph = {
        ...payload,
        nodes: [...payload.nodes, { id: "omitted" }, { id: "also-omitted" }],
        edges: [...payload.edges, { id: "off", source: "n1", target: "omitted" }],
      };
      const hints = vi.fn(async () => []);
      act(() =>
        root.render(
          <GraphView
            data={graph}
            limits={{ maxNodes: 1, maxEdges: 1 }}
            expansionSource={{ hints, load: async () => null, add: () => undefined }}
            forceTable
          />,
        ),
      );
      await act(async () => vi.runAllTimersAsync());
      expect(hints).toHaveBeenCalledExactlyOnceWith(
        [expect.objectContaining({ id: "n1" })],
        graph.edges,
        expect.any(AbortSignal),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an unrelated incomplete result partial after adopting and exhausting a cursor", () => {
    const incomplete = { ...payload, truncated: true };
    const adopted = mergeGraphPayloads(incomplete, {
      ...payload,
      truncated: true,
      meta: { continuation: "cursor", continuationRoot: "n1" },
    });
    expect(adopted.meta).toMatchObject({ continuationRoot: "n1", unpageableTruncation: true });
    const final = mergeGraphPayloads(adopted, payload, true);
    expect(final.meta?.continuation).toBeUndefined();
    expect(final.truncated).toBe(true);
    expect(final.stats).toBeUndefined();
  });

  it("loads a partial graph once and clears the notice after the last page", async () => {
    const first = {
      ...payload,
      truncated: true,
      meta: { continuation: "next", continuationRoot: "n1" },
    };
    const next = {
      ...payload,
      nodes: [payload.nodes[0]!, { id: "n3", labels: ["Person"] }],
      edges: [{ id: "e2", source: "n3", target: "n1", type: "DIRECTED" }],
    };
    const loadMore = vi.fn(async () => next);
    const source = {
      load: async () => null,
      loadMore,
      add: () => undefined,
      addPage: (page: GraphPayload) => {
        render(mergeGraphPayloads(first, page, true));
        return true;
      },
    };
    const render = (data: GraphPayload) =>
      root.render(<GraphView data={data} handleRef={handle} expansionSource={source} forceTable />);
    act(() => render(first));
    const load = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === "Load more",
    )!;
    await act(async () => {
      load.click();
      load.click();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(handle.current!.getViewState().nodes.map(({ id }) => id)).toEqual(["n1", "n2", "n3"]);
    expect(container.textContent).not.toContain("Showing a partial graph");
  });

  it("keeps a percentage height on the embedded view so the dashboard can size the canvas", () => {
    act(() =>
      root.render(<GraphView data={payload} variant="embedded" height="100%" forceTable />),
    );
    expect(container.firstElementChild).toHaveProperty("style.height", "100%");
  });

  it("keeps a saved path usable while embedded controls start collapsed", () => {
    act(() =>
      root.render(
        <GraphView
          key="embedded"
          data={payload}
          handleRef={handle}
          initialView={{ trace: { from: '["id","n1"]', to: '["id","n2"]' } }}
          variant="embedded"
          forceTable
        />,
      ),
    );
    const controls = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Graph controls",
    )!;
    const path = () => container.querySelector('[aria-label="Path explorer"]');
    expect(controls.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("Find connections");
    expect(path()?.textContent).toContain("1 hop");
    act(() => controls.click());
    expect(controls.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Find connections");
    expect(path()?.textContent).toContain("Path only");
    act(() => controls.click());
    expect(path()?.textContent).toContain("1 hop");
    act(() => path()!.querySelector<HTMLButtonElement>('[aria-label="Close path"]')!.click());
    expect(path()).toBeNull();
  });

  it("keeps ONE handle object, live across view-state changes", () => {
    // `GraphPanel` stores `handleRef.current` in the workspace at connect time
    // and reconnects only when the payload, title or panel visibility change.
    // A handle rebuilt on every render therefore leaves the workspace — and
    // so every client tool — holding a closure over the view as it was when
    // the panel opened: `graph_get_view` answering without the search the
    // user has since typed, `graph_select_node` accepting a node hidden after
    // connection.
    const connected = handle.current!;

    act(() => {
      handle.current!.search("Fritz");
    });
    hideLabel("Movie");

    // Identity first: this is what the workspace holds.
    expect(handle.current).toBe(connected);
    // And it answers with the CURRENT view, not the one it was built with.
    const view = connected.getViewState();
    expect(view.query).toBe("Fritz");
    expect(view.hiddenLabels).toEqual(["Movie"]);
    expect(view.nodes.map((n) => n.id)).toEqual(["n2"]);
  });

  it("drops a pin when its node leaves the payload", () => {
    // A pin is an id, and an id outlives the node it named. Left in the set, a
    // later graph carrying the same id gets that node frozen on arrival — by a
    // pin the user made for a different graph entirely.
    const pinButton = () =>
      [...container.querySelectorAll("button")].find(
        (b) => b.getAttribute("title") === "Unpin all nodes",
      );
    expect(pinButton()).toBeFalsy();

    act(() => {
      handle.current!.select("n2");
    });
    const freeze = [...container.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Freeze",
    );
    expect(freeze, "no Freeze control on the drawer").toBeTruthy();
    act(() => freeze!.click());
    expect(pinButton(), "pin was not registered").toBeTruthy();

    // A graph that no longer has n2.
    act(() =>
      root.render(
        <GraphView
          data={{ ...payload, nodes: [payload.nodes[0]!], edges: [] }}
          handleRef={handle}
        />,
      ),
    );
    expect(pinButton(), "pin survived its node").toBeFalsy();
  });

  it("counts the DRAWN graph in the toolbar and the canvas label", () => {
    // A legend toggle is a primary control, so this is what a user sees every
    // time they use one: the toolbar said "2 nodes · 1 link" beside a canvas
    // showing one node and nothing joining it, and the canvas `aria-label`
    // repeated the same wrong totals to a screen reader.
    expect(container.textContent).toContain("2 nodes · 1 link");
    hideLabel("Person");
    expect(container.textContent).toContain("1 node · 0 links");
  });

  it("reports edge endpoints as ids", () => {
    // force-graph REPLACES `source`/`target` with the node objects once the
    // simulation has run, so handing the links out raw put whole simulation
    // objects — mutable layout fields and all — where the caller reads an id.
    // The engine does not run here (no canvas), so this pins the contract and
    // `endpointId` — the normalisation itself — is pinned in graph-model.
    const view = handle.current!.getViewState();
    expect(view.edges).toEqual([
      expect.objectContaining({ id: "e1", source: "n2", target: "n1", type: "DIRECTED" }),
    ]);
    for (const edge of view.edges) {
      expect(typeof edge.source).toBe("string");
      expect(typeof edge.target).toBe("string");
    }
  });

  it("reports only what is drawn once a label is filtered out", () => {
    hideLabel("Person");
    const view = handle.current!.getViewState();
    expect(view.nodes.map((n) => n.id)).toEqual(["n1"]);
    // The relationship goes with it — an arrow to a node that is not there
    // reads as a missing node rather than as a filter working.
    expect(view.edges).toEqual([]);
    expect(view.hiddenLabels).toEqual(["Person"]);
  });

  it("counts search matches among the DRAWN nodes only", () => {
    // The toolbar states a number to the user. Counted from the payload, it
    // reported a match while every node on screen was dimmed and nothing was
    // found — whenever the only hit was one the legend hid or the cap dropped.
    const matchLabel = () =>
      [...container.querySelectorAll("span")]
        .map((el) => el.getAttribute("aria-label"))
        .find((label) => label?.includes("matching"));

    act(() => {
      handle.current!.search("Fritz");
    });
    expect(matchLabel()).toBe("1 matching node");
    hideLabel("Person");
    expect(matchLabel()).toBe("0 matching nodes");
  });

  it("says when the selection is no longer drawn, without dropping it", () => {
    // A legend filter is a view toggle, not a deletion: the drawer stays open
    // and its properties are what the user is reading. But `nodes` excludes
    // the node, so reporting the selection bare made the result contradict
    // itself.
    act(() => {
      handle.current!.select("n2");
    });
    expect(handle.current!.getViewState().selectionDrawn).toBe(true);
    hideLabel("Person");
    const view = handle.current!.getViewState();
    expect(view.selection?.id).toBe("n2");
    expect(view.selectionDrawn).toBe(false);
    expect(view.nodes.map((n) => n.id)).not.toContain("n2");
  });

  it("refuses to select a node the legend has hidden", () => {
    // Reporting success opens the drawer on something invisible, and the agent
    // then describes a node the user cannot see.
    expect(handle.current!.select("n2")).toBe(true);
    hideLabel("Person");
    expect(handle.current!.select("n2")).toBe(false);
    expect(handle.current!.select("n1")).toBe(true);
  });
});

it("publishes selected edge property changes without bigint/string collisions", () => {
  const changed = vi.fn();
  const render = (value: bigint | string) =>
    act(() =>
      root.render(
        <GraphView
          data={{ ...payload, edges: [{ ...payload.edges[0]!, properties: { value } }] }}
          onEdgeSelectionChange={changed}
          handleRef={handle}
        />,
      ),
    );
  render(10n);
  const edge = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "DIRECTED",
  )!;
  act(() => edge.click());
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ properties: { value: 10n } }));
  changed.mockClear();
  render("10");
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ properties: { value: "10" } }),
  );
});

it("reports a selected relationship hidden by a label filter", () => {
  const edge = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "DIRECTED",
  )!;
  act(() => edge.click());
  expect(graphViewSummary(handle.current!.getViewState(), payload).selectedEdgeHidden).toBe(false);
  hideLabel("Movie");
  expect(handle.current!.getViewState().selectedEdge?.id).toBe("e1");
  expect(graphViewSummary(handle.current!.getViewState(), payload).selectedEdgeHidden).toBe(true);
});

it("restores engine positions and refreshes the starting selection on merge", () => {
  const data = {
    ...payload,
    meta: { expanded: "n1" },
    nodes: [...payload.nodes, { id: "n3", caption: "Archive" }],
    edges: [...payload.edges, { id: "e2", source: "n3", target: "n1", type: "HAS_CHILD" }],
  };
  const render = (graph: GraphPayload) =>
    act(() =>
      root.render(<GraphView key="neighbourhood" data={graph} handleRef={handle} forceTable />),
    );
  render(data);
  const button = (label: string) =>
    act(() =>
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent?.startsWith(label))!
        .click(),
    );
  const person = () => handle.current!.getViewState().nodes.find((n) => n.id === "n2");
  const frozen = person()!;
  Object.assign(frozen, { x: 41, y: 10, fx: 41, fy: 10 });
  button("Structure");
  expect(person()).toBeUndefined();
  button("Connections");
  expect(person()).toBe(frozen);
  expect(person()).toMatchObject({ fx: 41, fy: 10 });
  button("◎ Start");
  render({
    ...data,
    nodes: data.nodes.map((n) => (n.id === "n1" ? { ...n, caption: "Updated film" } : n)),
  });
  expect(handle.current!.getViewState().selection?.caption).toBe("Updated film");
  expect(container.querySelector("h2")?.textContent).toBe("Updated film");
});

it("keeps document structure hidden through focus and adds only matching preview rows", async () => {
  const base = {
    ...payload,
    meta: { expanded: "n1" },
    nodes: [...payload.nodes, { id: "folder", caption: "Archive" }],
    edges: [...payload.edges, { id: "tree", source: "folder", target: "n1", type: "HAS_CHILD" }],
  };
  const neighbours = Array.from({ length: 12 }, (_, i) => ({
    id: "ref" + i,
    caption: "Report " + i,
  }));
  const load = vi.fn(async () => ({
    ...payload,
    nodes: [payload.nodes[0]!, ...neighbours],
    edges: neighbours.map((n) => ({ id: "to" + n.id, type: "CITES", source: "n1", target: n.id })),
  }));
  const add = vi.fn();
  act(() =>
    root.render(
      <GraphView
        key="mixed"
        data={base}
        expansionSource={{ load, add }}
        handleRef={handle}
        forceTable
      />,
    ),
  );
  const click = async (label: string) =>
    act(async () => {
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent?.trim().startsWith(label))!
        .click();
    });
  await click("◎ Start");
  await click("Focus");
  expect(handle.current!.getViewState().nodes).toHaveLength(2);
  await click("Exit focus");
  await click("Expand neighbours");
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search neighbours"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "report 11",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).toContain("1 match · 1 selected");
  await click("Add selection");
  expect(add.mock.calls[0]![0].edges.map((e: { id: string }) => e.id)).toEqual(["toref11"]);
  expect(handle.current!.getViewState().nodes).toHaveLength(2);
  await click("All");
  expect(handle.current!.getViewState().nodes).toHaveLength(3);
});

it("traces visible paths, inspects intermediate steps and resets hidden endpoints", () => {
  const data = {
    ...payload,
    meta: { expanded: "n1" },
    nodes: [...payload.nodes, { id: "n3", labels: ["File"], caption: "Script" }],
    edges: [...payload.edges, { id: "e2", source: "n2", target: "n3", type: "CITES" }],
  };
  act(() => root.render(<GraphView key="path" data={data} handleRef={handle} forceTable />));
  const bar = () => container.querySelector('[aria-label="Path explorer"]')!;
  const click = (label: string, scope: Element = container) =>
    act(() => {
      [...scope.querySelectorAll("button")]
        .find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label)!
        .click();
    });
  const choose = (id: string) =>
    act(() => {
      handle.current!.select(id);
    });
  choose("n3");
  click("Trace path");
  expect(bar().textContent).toContain("2 hops");
  expect(bar().textContent).toContain("←Directed");
  expect(bar().textContent).toContain("Cites→");
  expect(container.querySelectorAll("tr[data-highlighted]")).toHaveLength(5);
  click("Fritz Lang", bar());
  expect(handle.current!.getViewState().selection?.id).toBe("n2");
  expect(bar().textContent).toContain("2 hops");
  click("Reverse path");
  expect(bar().textContent).toContain("←Cites");
  click("Start here");
  expect(bar().textContent).toContain("Select a destination");
  choose("n3");
  expect(bar().textContent).toContain("1 hop");
  hideLabel("File");
  expect(bar().textContent).not.toContain("Script");
  click("Close path");
  expect(bar()).toBeNull();
});

it("discovers an unseen destination and opens only the connecting cards", async () => {
  const start = { ...payload, meta: { expanded: "n1" } };
  const next = {
    ...payload,
    legend: { Document: { captionKey: "display" } },
    nodes: [
      payload.nodes[1]!,
      {
        id: "script",
        labels: ["Document"],
        properties: { name: "internal", display: "Screenplay" },
      },
    ],
    edges: [{ id: "credit", source: "n2", target: "script", type: "WROTE" }],
  };
  const load = vi.fn(async (n: { id: string }) => (n.id === "n1" ? start : next));
  const add = vi.fn((slice: GraphPayload) => {
    root.render(
      <GraphView
        key="discover"
        data={{
          ...start,
          legend: slice.legend,
          nodes: [...slice.nodes, { id: "other" }],
          edges: [
            ...slice.edges,
            { id: "otherLink", source: "n1", target: "other", type: "OTHER" },
          ],
        }}
        handleRef={handle}
        forceTable
        expansionSource={{ load, add }}
      />,
    );
  });
  act(() =>
    root.render(
      <GraphView
        key="discover"
        data={start}
        handleRef={handle}
        forceTable
        expansionSource={{ load, add }}
      />,
    ),
  );
  const click = async (label: string, scope: Element = container) =>
    act(async () => {
      [...scope.querySelectorAll("button")]
        .find((b) => b.textContent?.trim().startsWith(label))!
        .click();
    });
  await click("Find connections");
  await click("Discover nearby");
  await click("Screenplay", container.querySelector('[aria-label="Find connections"]')!);
  expect(add).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[aria-label="Path explorer"]')?.textContent).toContain("2 hops");
  await click("Path only");
  const cards = container.querySelector('[aria-label="Path cards"]')!;
  expect(cards.querySelectorAll("button")).toHaveLength(3);
  expect(cards.textContent).toContain("Wrote");
  expect(handle.current!.getViewState().nodes.map((n) => n.id)).toEqual(["n1", "n2", "script"]);
  expect(handle.current!.getViewState().edges.map((e) => e.id)).toEqual(["e1", "credit"]);
  expect(handle.current!.select("other")).toBe(false);
  await click("Find connections");
  expect(handle.current!.getViewState().nodes).toHaveLength(4);
  expect(container.querySelector('[aria-label="Path cards"]')).toBeNull();
  await click("Find connections");
  expect(handle.current!.getViewState().nodes).toHaveLength(3);
  act(() => {
    handle.current!.select("n2");
  });
  expect(handle.current!.getViewState().nodes).toHaveLength(3);
  await click("Path only");
  expect(container.querySelector('[aria-label="Path cards"]')).toBeNull();
  expect(handle.current!.getViewState().nodes).toHaveLength(4);
});

it("compares host paths and applies a different branch without loading unrelated nodes", async () => {
  const data = { ...payload, edges: [] };
  const paths = vi.fn(async () => ({
    ...data,
    nodes: [
      ...data.nodes,
      { id: "a", caption: "Archive" },
      { id: "b", caption: "Studio" },
      { id: "extra" },
    ],
    edges: ["a", "b"].flatMap((id) => [
      { id: "in" + id, source: id, target: "n1", type: "SUPPLIED" },
      { id: "out" + id, source: id, target: "n2", type: "EMPLOYED" },
    ]),
  }));
  const load = vi.fn();
  const add = vi.fn((slice: GraphPayload) => {
    root.render(
      <GraphView
        key="host"
        data={slice}
        handleRef={handle}
        forceTable
        expansionSource={{ load, paths, add }}
      />,
    );
  });
  act(() =>
    root.render(
      <GraphView
        key="host"
        data={data}
        handleRef={handle}
        forceTable
        expansionSource={{ load, paths, add }}
      />,
    ),
  );
  const click = async (label: string, scope: Element = container) =>
    act(async () => {
      const button = [...scope.querySelectorAll("button")].find((b) =>
        b.textContent?.trim().startsWith(label),
      );
      expect(button, label).toBeTruthy();
      button!.click();
    });
  await click("Find connections");
  await click("Fritz Lang", container.querySelector('[aria-label="Find connections"]')!);
  expect(paths).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
  expect(add.mock.calls[0]![0].nodes).toHaveLength(4);
  await click("Compare paths");
  const panel = container.querySelector('section[aria-label="Compare paths"]')!;
  expect(panel.textContent).toContain("Archive");
  expect(panel.textContent).toContain("Studio");
  expect(panel.textContent).toContain("Incoming");
  expect(panel.textContent).toContain("Outgoing");
  await click("Path 2", panel);
  expect(panel.querySelector("[aria-pressed=true]")?.textContent).toContain("Path 2");
  await click("Path only");
  expect(handle.current!.getViewState().nodes).toHaveLength(3);
  const cards = container.querySelector('[aria-label="Path cards"]')!;
  const step = cards.querySelectorAll("button")[1]!;
  const via = step.textContent!.includes("Studio") ? "Studio" : "Archive";
  await act(async () => step.click());
  await click("Find connections", container.querySelector('[role="dialog"]')!);
  const finder = container.querySelector('[aria-label="Find connections"]')!;
  expect(finder.textContent).toContain(via);
  await click("Metropolis", finder);
  await click("Previous path");
  expect(container.querySelector('[aria-label="Path cards"]')?.textContent).toContain(via);
  expect(handle.current!.getViewState().nodes).toHaveLength(3);
});

it.each(["complete", "close", "fail"])(
  "opens the direct path before alternatives %s",
  async (mode) => {
    let finish!: (value: GraphPayload) => void;
    let fail!: () => void;
    const paths = vi.fn(
      (_from: unknown, _to: unknown, _signal: AbortSignal) =>
        new Promise<GraphPayload>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    );
    const add = vi.fn((data: GraphPayload) => render(data));
    const source = { paths, add, load: vi.fn() };
    function render(data: GraphPayload) {
      root.render(
        <GraphView
          key="async"
          data={data}
          forceTable
          expansionSource={source}
          handleRef={handle}
        />,
      );
    }
    act(() => render(payload));
    const click = async (label: string, scope: Element = container) =>
      act(async () => {
        const button = [...scope.querySelectorAll("button")].find((b) =>
          b.textContent?.trim().startsWith(label),
        );
        expect(button, label).toBeTruthy();
        button!.click();
      });
    await click("Find connections");
    await click("Fritz Lang", container.querySelector("section[aria-label='Find connections']")!);
    expect(container.querySelector("section[aria-label='Find connections']")).toBeNull();
    expect(container.textContent).toContain("Finding alternative paths");
    await click("Path only");
    expect(container.querySelector("[aria-label='Path cards']")).toBeTruthy();
    if (mode === "close") {
      await click("Trace path");
      expect(paths.mock.calls[0]![2].aborted).toBe(true);
    }
    if (mode === "fail") {
      await act(async () => fail());
      expect(container.textContent).toContain("Retry");
      expect(container.querySelector("[aria-label='Path cards']")).toBeTruthy();
      await click("Retry");
      expect(paths).toHaveBeenCalledTimes(2);
    }
    await act(async () =>
      finish({
        ...payload,
        truncated: true,
        nodes: [...payload.nodes, { id: "a" }, { id: "other" }],
        edges: [
          ...payload.edges,
          { id: "x", source: "n1", target: "a", type: "X" },
          { id: "y", source: "a", target: "n2", type: "Y" },
        ],
      }),
    );
    if (mode === "close") expect(add).not.toHaveBeenCalled();
    else {
      expect(add.mock.calls[0]![0].nodes).toHaveLength(3);
      expect(container.textContent).toContain("Path 1 of 2");
      expect(container.textContent).toContain("Search limits reached");
      expect(handle.current!.getViewState().nodes).toHaveLength(2);
    }
  },
);

it.each([true, false])(
  "discovers local alternatives when a path host delegates (host %s)",
  async (host) => {
    const load = vi.fn(async ({ id }: { id: string }) => ({
      ...payload,
      nodes: [...payload.nodes, { id: "a" }],
      edges: [{ id: "edge" + id, source: id, target: "a", type: "X" }],
    }));
    const add = vi.fn();
    const paths = host ? vi.fn(async () => null) : undefined;
    act(() =>
      root.render(
        <GraphView
          key="fallback"
          forceTable
          data={{ ...payload, meta: { findFrom: "n1" } }}
          expansionSource={{ load, add, paths }}
        />,
      ),
    );
    const finder = container.querySelector("section[aria-label='Find connections']")!;
    await act(async () =>
      [...finder.querySelectorAll("button")]
        .find((b) => b.textContent?.includes("Fritz Lang"))!
        .click(),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0]![0].nodes).toHaveLength(3);
    expect(container.textContent).toContain("1 hop");
  },
);

it("keeps a second route from a destination lookup without adding unrelated neighbours", async () => {
  const { directRoutes } = await import("../connection-finder.tsx");
  const slice = directRoutes(
    {
      ...payload,
      nodes: [...payload.nodes, { id: "a" }, { id: "other" }],
      edges: [
        ...payload.edges,
        { id: "x", source: "n1", target: "a", type: "X" },
        { id: "y", source: "a", target: "n2", type: "Y" },
        { id: "extra", source: "other", target: "n2", type: "X" },
      ],
    },
    "n1",
    "n2",
  );
  expect(slice?.edges.map((e) => e.id)).toEqual(["e1", "x", "y"]);
  expect(slice?.nodes.map((n) => n.id)).toEqual(["n1", "n2", "a"]);
});

it("restores label visibility and drops forward history after branching", () => {
  hideLabel("Movie");
  const travel = (way: string) =>
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="' + way + ' in exploration"]')!
        .click(),
    );
  travel("Back");
  expect(handle.current!.getViewState().nodes).toHaveLength(2);
  travel("Forward");
  expect(handle.current!.getViewState().nodes).toHaveLength(1);
  travel("Back");
  hideLabel("Person");
  expect(
    container.querySelector<HTMLButtonElement>('[aria-label="Forward in exploration"]')!.disabled,
  ).toBe(true);
});

it("shows a first server route and compares only the two selected alternatives", async () => {
  const graph = (ids: string[]): GraphPayload => ({
    ...payload,
    nodes: [...payload.nodes, ...ids.map((id) => ({ id, caption: "Via " + id }))],
    edges: ids.flatMap((id) => [
      { id: id + "1", source: "n1", target: id, type: "USES" },
      { id: id + "2", source: id, target: "n2", type: "USES" },
    ]),
  });
  let finish!: (g: GraphPayload) => void;
  const paths = vi
    .fn()
    .mockResolvedValueOnce({ ...graph(["a"]), meta: { morePaths: true } })
    .mockImplementationOnce(
      () =>
        new Promise<GraphPayload>((resolve) => {
          finish = resolve;
        }),
    );
  const source = { paths, add: (g: GraphPayload) => render(g), load: vi.fn() };
  function render(data: GraphPayload) {
    root.render(<GraphView key="progress" data={data} expansionSource={source} forceTable />);
  }
  act(() => render(graph([])));
  const click = async (label: string, scope: Element = container) =>
    act(async () => {
      [...scope.querySelectorAll("button")]
        .find((b) => b.textContent?.trim().startsWith(label))!
        .click();
    });
  await click("Find connections");
  await click("Fritz Lang", container.querySelector("section[aria-label='Find connections']")!);
  expect(paths.mock.calls.map((c) => c[3])).toEqual(["first", "alternatives"]);
  expect(container.textContent).toContain("Finding alternative paths");
  expect(container.textContent).toContain("2 hops");
  await act(async () => finish(graph(["a", "b", "c"])));
  await click("Compare paths");
  const panel = container.querySelector("section[aria-label='Compare paths']")!;
  await click("Paths 2 + 3", panel);
  expect(panel.textContent).not.toContain("Via a");
  expect(panel.textContent).toContain("Via b");
  expect(panel.textContent).toContain("Via c");
  await click("All paths", panel);
  expect(panel.textContent).toContain("Via a");
});

it("skips invalid intermediate snapshots when hiding a path endpoint", () => {
  act(() =>
    root.render(
      <GraphView
        key="settled"
        data={payload}
        initialView={{ trace: { from: '["id","n1"]', to: '["id","n2"]', cards: true } }}
      />,
    ),
  );
  const travel = (way: string) =>
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="' + way + ' in exploration"]')!
        .click(),
    );
  expect(container.querySelector('[aria-label="Path cards"]')).toBeTruthy();
  hideLabel("Person");
  expect(container.querySelector('[aria-label="Path cards"]')).toBeNull();
  travel("Back");
  expect(container.querySelector('[aria-label="Path cards"]')).toBeTruthy();
  travel("Forward");
  expect(container.querySelector('[aria-label="Path cards"]')).toBeNull();
});

it("restores past views against the current drawing and skips expired destinations", () => {
  act(() =>
    root.render(
      <GraphView
        key="reload"
        handleRef={handle}
        data={payload}
        initialHistory={[{ hiddenLabels: ["Movie"] }, { trace: { from: "missing" } }]}
      />,
    ),
  );
  act(() =>
    container.querySelector<HTMLButtonElement>('[aria-label="Back in exploration"]')!.click(),
  );
  expect(handle.current!.getViewState().nodes).toHaveLength(1);
  expect(
    container.querySelector<HTMLButtonElement>('[aria-label="Back in exploration"]')!.disabled,
  ).toBe(true);
});

it.each([true, false])(
  "retains Forward when routes have disappeared (connected %s)",
  (connected) => {
    act(() =>
      root.render(
        <GraphView
          key="changed"
          data={connected ? payload : { ...payload, edges: [] }}
          initialHistory={[
            { hiddenLabels: ["Movie"] },
            {
              trace: {
                from: '["id","n1"]',
                to: '["id","n2"]',
                cards: true,
                comparing: true,
                overlay: true,
              },
            },
          ]}
        />,
      ),
    );
    const travel = (way: string) =>
      container.querySelector<HTMLButtonElement>('[aria-label="' + way + ' in exploration"]')!;
    act(() => travel("Back").click());
    expect(travel("Forward").disabled).toBe(false);
    act(() => travel("Forward").click());
    expect(travel("Forward").disabled).toBe(true);
  },
);
