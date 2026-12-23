import { useNeighbourhoodPage } from "./use-neighbourhood-page.ts";
import { useExplorationHistory } from "./use-exploration-history.tsx";
import { usePathAlternatives } from "./use-path-alternatives.tsx";
import { groupWorkspaces } from "./workspace-layout.ts";
import { useExpansionEvidence } from "./use-expansion-evidence.ts";
import { routeOverlay } from "./route-overlay.ts";
import { relationshipName } from "./model.ts";
import { PathComparison } from "./path-comparison.tsx";
import { ConnectionFinder, finderWidth } from "./connection-finder.tsx";
import { PathCards, pathSnapshot } from "./path-cards.tsx";
import { ChevronDown, Route, Network, PanelsTopLeft, SlidersHorizontal } from "lucide-react";
import { GraphPathBar } from "./graph-path-bar.tsx";
import { tracePaths } from "./graph-path.ts";
import { GraphDropdown } from "./graph-dropdown.tsx";
import { GraphPerspectives } from "./graph-perspectives.tsx";
import { GraphExpand } from "./graph-expand.tsx";
import {
  isStructure,
  project,
  type Perspective,
  type Direction,
  type ExpansionSource,
} from "./exploration.ts";
import { GraphConnections } from "./graph-connections.tsx";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Button, cn } from "@lykomi/web-primitives";
import {
  deepEqual,
  primaryLabel,
  type GraphEdge,
  type GraphNode,
  type GraphPayload,
} from "./model.ts";
import { GraphLegend } from "./graph-legend.tsx";
import { GraphInspector, GRAPH_INSPECTOR_WIDTH } from "./graph-inspector.tsx";
import { GraphToolbar } from "./graph-toolbar.tsx";
import { GraphEmptyState, GraphLossNotice } from "./graph-notice.tsx";
import { GraphTable } from "./graph-table.tsx";
import { useElementSize } from "./use-element-size.ts";
import {
  endpointId,
  useGraphModel,
  DEFAULT_LIMITS,
  type GraphModelLimits,
} from "./use-graph-model.ts";
import { useGraphStyling, type GraphStyling } from "./use-graph-styling.ts";
import { useGraphTheme } from "./use-graph-theme.ts";
import { useGraphViewState } from "./use-graph-view-state.ts";
import type { GraphCanvasHandle, GraphLayout } from "./graph-canvas.tsx";
import type { GraphLinkResolver } from "./graph-links.ts";

/**
 * The engine is code-split.
 *
 * `react-force-graph-2d` pulls in force-graph and the d3 force/zoom/drag
 * stack. A chat app that shows one graph card in ten conversations should not
 * pay for that on first paint, and a host that only wants the payload types
 * should not pay for it at all.
 */
const GraphCanvas = lazy(() => import("./graph-canvas.tsx"));

export interface GraphViewFilter {
  nodeTypes?: string[];
  relationship?: string;
  perspective?: Perspective;
  direction?: Direction;
  reset?: boolean;
}

export interface GraphViewHandle {
  zoomToFit: (durationMs?: number) => void;
  centerOn: (nodeId: string, durationMs?: number) => void;
  /** Smallest pan that brings a node into view; a no-op if it already is. */
  reveal: (nodeId: string, durationMs?: number) => void;
  search: (term: string) => void;
  filter?: (filter: GraphViewFilter) => { error?: string };
  /**
   * Select a node by id, or clear with `null`. Returns whether it worked:
   * a node in the payload can still be absent from what is RENDERED, because
   * `selectConnectedCore` caps a large graph — and a caller that assumed
   * success would tell the user about a node that is not on screen.
   */
  select: (nodeId: string | null) => boolean;
  unpinAll: () => void;
  /**
   * What the view is actually showing — the single honest answer to "what is
   * on screen", which is why anything REPORTING on the graph reads it.
   *
   * `nodes`/`edges` are what is DRAWN: the payload capped to the connected
   * core, then filtered by the legend. Counting the payload instead described
   * a graph the user was not looking at, in two directions at once — the
   * agent naming nodes the cap had dropped, and a hidden label still counted.
   *
   * It also exists because the view OUTLIVES the workspace it publishes to.
   * Closing the tool panel disconnects the workspace but does not unmount this
   * component, so on reopening, the drawer and the search box still show what
   * they showed — while the change callbacks, which fire only on change, have
   * nothing to report. A host reconnecting reads this instead of guessing.
   */
  getViewState: () => GraphViewState_Reported;
}

/** What {@link GraphViewHandle.getViewState} reports. */
export interface GraphViewState_Reported {
  selection: GraphNode | null;
  /** A relationship can be selected too, and the drawer shows it. */
  selectedEdge: GraphEdge | null;
  query: string;
  hiddenLabels: string[];
  filters?: Pick<GraphViewFilter, "direction" | "perspective" | "relationship">;
  /** Whether the selected node is among the DRAWN nodes. False when none. */
  selectionDrawn: boolean;
  /** Nodes actually drawn: capped to the connected core, legend filter applied. */
  nodes: GraphNode[];
  /** Relationships actually drawn, re-filtered against the surviving nodes. */
  edges: GraphEdge[];
  /** Whether anything was dropped to get here — the cap, or a dangling edge. */
  lossy: boolean;
}

/**
 * Is there a canvas that can actually be DRAWN on?
 *
 * `typeof HTMLCanvasElement === "undefined"` was the wrong question. A stock
 * jsdom defines the class and then throws "Not implemented" from
 * `getContext`, so a consumer's test rendering `GraphView` took the engine
 * path and hit unimplemented APIs instead of the readable table this fallback
 * exists to give them. Asking for the context answers what the caller meant.
 *
 * Probed once: the answer cannot change within a page, and this is read on
 * every render.
 */
let usableCanvas: boolean | undefined;
function hasUsableCanvas(): boolean {
  if (usableCanvas !== undefined) return usableCanvas;
  if (typeof document === "undefined" || typeof HTMLCanvasElement === "undefined") {
    usableCanvas = false;
    return usableCanvas;
  }
  try {
    usableCanvas = document.createElement("canvas").getContext("2d") !== null;
  } catch {
    usableCanvas = false;
  }
  return usableCanvas;
}

import {
  restoreView,
  viewKey,
  type GraphViewSettings,
  type GraphWorkspaceResolver,
} from "./view-settings.ts";
export interface GraphViewProps {
  initialHistory?: GraphViewSettings[];
  initialView?: GraphViewSettings;
  onViewChange?: (view: GraphViewSettings) => void;
  workspaceForNode?: GraphWorkspaceResolver;

  data: GraphPayload;
  /** `embedded` keeps the full explorer with its controls collapsed initially. */
  variant?: "inline" | "full" | "embedded";
  /** Embedded views use numeric heights for the drawing and CSS heights for the whole view. */
  height?: number | string;
  className?: string;
  styling?: GraphStyling;
  limits?: GraphModelLimits;
  /**
   * Called when the user asks to expand a node (double-click, or the
   * inspector's Expand button). The host runs whatever query that means and
   * feeds a larger payload back in through `data` — the view never queries.
   */
  expansionSource?: ExpansionSource;
  /** Render a host chat action from the selected route's visible facts. */
  pathHelp?: (context: Record<string, unknown>) => ReactNode;
  onExpandNode?: (node: GraphNode) => void;
  onSelectionChange?: (node: GraphNode | null) => void;
  onEdgeSelectionChange?: (edge: GraphEdge | null) => void;
  onFullscreen?: () => void;
  isFullscreen?: boolean;
  /** Fires when the search term changes, whoever changed it. */
  onQueryChange?: (query: string) => void;
  /**
   * Fires when the legend filter changes: the labels currently switched OFF.
   *
   * Hosts publish it so anything REPORTING on the graph agrees with what is
   * drawn — a hidden label's nodes and relationships are not on screen, and
   * counting them describes a screen nobody is looking at.
   */
  onFilterChange?: (hiddenLabels: readonly string[]) => void;
  /**
   * Extra footer actions for the details drawer, rendered for the selected
   * node. The host owns them — the view has no opinion about what "pin to
   * chat" or "open the record" mean.
   */
  inspectorActions?: (node: GraphNode) => ReactNode;
  /**
   * How the host opens its own addresses (`spaces://…`) in a node's details.
   * Without it only web links are followed; this view knows no routing.
   */
  resolveAppLink?: GraphLinkResolver;
  /** Render the table instead of the canvas. Used by tests and print. */
  forceTable?: boolean;
  handleRef?: Ref<GraphViewHandle>;
}

/**
 * Run after the frame that opens the details drawer.
 *
 * Callers frame a node right after selecting it (`graph_select_node` does
 * exactly that), and it is the selection that opens the drawer — so on this
 * tick the width deciding what is visible does not exist yet. Framing now
 * would put the node underneath the panel about to describe it.
 */
function afterDrawer(run: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else run();
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/**
 * An interactive, force-directed graph.
 *
 * Source-agnostic by construction: it takes a {@link GraphPayload} and knows
 * nothing about where the nodes came from. Expansion is a callback, so the view
 * never issues a query of its own.
 */
export function GraphView({
  data,
  initialHistory,
  initialView,
  onViewChange,
  workspaceForNode,
  variant = "full",
  height = 420,
  className,
  styling,
  limits = DEFAULT_LIMITS,
  onExpandNode,
  expansionSource,
  pathHelp,
  onSelectionChange,
  onEdgeSelectionChange,
  onFullscreen,
  isFullscreen,
  onQueryChange,
  onFilterChange,
  inspectorActions,
  resolveAppLink,
  forceTable = false,
  handleRef,
}: GraphViewProps) {
  const hasExplorer = variant !== "inline";
  const [controlsExpanded, setControlsExpanded] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState(GRAPH_INSPECTOR_WIDTH);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const embedded = variant === "embedded" && !(isFullscreen ?? fullscreen);
  const showControls = !embedded || controlsExpanded;
  const fixedDrawingHeight = embedded && typeof height === "number";
  useEffect(() => {
    const update = () =>
      setFullscreen(Boolean(container && document.fullscreenElement === container));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [container]);
  const toggleFullscreen = async () => {
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === container) await document.exitFullscreen();
      else await container?.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  };
  // The canvas is opaque to a screen reader; the table is the same graph as
  // real DOM. Off by default, one button away.
  const [tableRequested, setTableRequested] = useState(false);
  const [canvasHost, setCanvasHost] = useState<HTMLDivElement | null>(null);
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const [saved] = useState(() => restoreView(data, initialView));
  const [layout, setLayout] = useState<GraphLayout>(saved.layout);
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null);
  const theme = useGraphTheme(container);
  const reducedMotion = usePrefersReducedMotion();

  // Reconcile once against the full payload. Exploration only changes which
  // engine objects are drawn, so returning to a view restores its pins.
  const original = useGraphModel(data, limits);
  const grouping = useMemo(
    () => (layout === "workspace" ? groupWorkspaces(original) : undefined),
    [layout, original],
  );
  const fullModel = grouping?.model ?? original;
  const canGroup = useMemo(
    () => new Set(original.nodes.map((n) => n.workspaceName)).size > 1,
    [original],
  );
  // An expansion replaces meta.expanded. Keep the entry point of this view.
  const [start] = useState(() => (hasExplorer ? data.meta?.expanded : undefined));
  const entryId =
    typeof start === "string" && fullModel.nodes.some((n) => n.id === start) ? start : undefined;
  const [perspective, setPerspective] = useState<Perspective>(
    () =>
      saved.perspective ??
      (entryId && data.edges.some((e) => !isStructure(e)) ? "connections" : "all"),
  );
  const [direction, setDirection] = useState<Direction>(saved.direction);
  const [history, setHistory] = useState<{ ids: string[]; index: number }>({ ids: [], index: -1 });
  const [preview, setPreview] = useState<string>();
  const focus = fullModel.nodes.find((n) => n.id === history.ids[history.index]);
  const focusId = focus?.id;
  const totals = useMemo(() => {
    const edges = focusId
      ? data.edges.filter((e) => e.source === focusId || e.target === focusId)
      : data.edges;
    const structure = edges.filter(isStructure).length;
    return { all: edges.length, structure, connections: edges.length - structure };
  }, [data.edges, focusId]);
  const [relation, setRelation] = useState(saved.relation);
  const [accent, setAccent] = useState(saved.accent);
  const [marks, setMarks] = useState<Set<string>>(() => new Set());
  const types = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of data.edges) {
      const type = edge.type || "";
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return counts;
  }, [data.edges]);
  const filtered = useMemo(
    () =>
      project(
        data,
        entryId,
        focusId,
        { perspective, direction: entryId || focusId ? direction : "both" },
        types.has(relation.slice(1)) ? relation : "",
      ),
    [data, entryId, focusId, perspective, direction, relation, types],
  );
  const model = useMemo(() => {
    if (filtered === data) return fullModel;
    const ids = new Set(filtered.nodes.map((node) => node.id));
    const edges = new Set(filtered.edges.map((edge) => edge.id));
    return {
      ...fullModel,
      nodes: fullModel.nodes.filter((n) => ids.has(n.id)),
      links: fullModel.links.filter((link) => edges.has(link.id)),
    };
  }, [filtered, data, fullModel]);
  const entry = fullModel.nodes.find((n) => n.id === entryId);
  const highlights = useMemo(
    () =>
      new Set(
        model.nodes
          .filter((n) => marks.has(n.id) || (accent && primaryLabel(n) === accent))
          .map((n) => n.id),
      ),
    [model.nodes, marks, accent],
  );
  const styleMap = useGraphStyling(data, theme, styling);
  const captionOf = useCallback(
    (node: GraphNode) => styleMap.styleForNode(node).caption,
    [styleMap],
  );
  const state = useGraphViewState(data, captionOf, styleMap.nameForLabel, saved.hiddenLabels);
  const size = useElementSize(canvasHost);
  const [pathControlsHost, setPathControlsHost] = useState<HTMLDivElement | null>(null);
  const pathControlsSize = useElementSize(pathControlsHost);
  const [frontier, setFrontier] = useState<{ nodes: Set<string>; edges: Set<string> }>();
  const { recordDiscovery, more, summaries } = useExpansionEvidence(
    data,
    original.nodes,
    expansionSource,
  );
  const neighbourhoodPage = useNeighbourhoodPage(data, expansionSource);

  // A `Map`, not `{}`. Labels come from the payload and the payload is
  // source-neutral — nothing stops a graph from having a label called
  // `constructor` or `toString`, and both the write (`out[label] ?? 0`) and
  // the legend\'s read would then find an inherited function where a count
  // belongs, so the chip shows a stringified function or `NaN`.
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const node of model.nodes) {
      const label = primaryLabel(node);
      out.set(label, (out.get(label) ?? 0) + 1);
    }
    return out;
  }, [model.nodes]);

  const { selection, selectNode: inspect } = state;
  const [trace, setTrace] = useState<{ from?: string; to?: string; route?: string } | undefined>(
    saved.trace,
  );
  const [overlayOn, setOverlayOn] = useState(saved.overlay);
  const [trail, setTrail] = useState<
    {
      from: string;
      to: string;
      route: string;
      cards: boolean;
      overlay: boolean;
      comparing: boolean;
    }[]
  >([]);
  const [comparing, setComparing] = useState(saved.comparing);
  const [cards, setCards] = useState(saved.cards);
  const [finding, setFinding] = useState<string | undefined>(() =>
    hasExplorer && typeof data.meta?.findFrom === "string" ? data.meta.findFrom : undefined,
  );

  const [pendingPath, setPendingPath] = useState<{
    from: string;
    to: string;
    data: GraphPayload;
    available?: GraphPayload;
  }>();
  const [pathNotice, setPathNotice] = useState("");
  const alternatives = usePathAlternatives(data, expansionSource, trace, finding, setPathNotice);
  const selectNode = useCallback(
    (node: GraphNode | null) => {
      inspect(node);
      if (node)
        setTrace((prev) =>
          !prev
            ? prev
            : prev.from === undefined
              ? { from: node.id }
              : { from: prev.from, to: node.id === prev.from ? undefined : node.id },
        );
    },
    [inspect],
  );
  useEffect(() => {
    if (preview && selection.node?.id !== preview) setPreview(undefined);
  }, [selection.node?.id, preview]);
  useEffect(() => {
    if (selection.node && !filtered.nodes.some((n) => n.id === selection.node?.id))
      state.clearSelection();
    if (selection.edge && !filtered.edges.some((e) => e.id === selection.edge?.id))
      state.clearSelection();
  }, [selection, filtered, state.clearSelection]);
  function resetFilters() {
    setPerspective("all");
    clearNarrowing();
  }
  function clearNarrowing() {
    setRelation("");
    setDirection("both");
    state.showAllLabels();
  }
  function navigateFocus(node: GraphNode, index?: number) {
    clearNarrowing();
    setHistory((prev) =>
      index === undefined
        ? { ids: [...prev.ids.slice(0, prev.index + 1), node.id], index: prev.index + 1 }
        : { ...prev, index },
    );
    selectNode(node);
  }
  function leaveFocus() {
    setHistory({ ids: [], index: -1 });
    clearNarrowing();
  }
  function expand(node: GraphNode) {
    if (expansionSource && hasExplorer) {
      if (selection.node?.id !== node.id) selectNode(node);
      setPreview(node.id);
    } else onExpandNode?.(node);
  }
  const requestExpand = expansionSource || onExpandNode ? expand : undefined;
  function travel(index: number) {
    const node = fullModel.nodes.find((n) => n.id === history.ids[index]);
    return node ? () => navigateFocus(node, index) : undefined;
  }

  /**
   * The graph as DRAWN: the capped model, minus anything the legend hides.
   *
   * One derivation, so the canvas, the readable table and the agent cannot
   * disagree about what is on screen. Hiding a label takes its relationships
   * with it — the canvas already does that through `linkVisibility`, and the
   * table showed them until this existed.
   */
  const backgroundModel = useMemo(() => {
    if (state.hiddenLabels.size === 0) return model;
    const nodes = model.nodes.filter((node) => !state.hiddenLabels.has(primaryLabel(node)));
    const ids = new Set(nodes.map((node) => node.id));
    const links = model.links.filter((link) => {
      const source = endpointId(link.source);
      const target = endpointId(link.target);
      return source !== undefined && target !== undefined && ids.has(source) && ids.has(target);
    });
    return { ...model, nodes, links };
  }, [model, state.hiddenLabels]);
  const pathStart = trace && backgroundModel.nodes.find((n) => n.id === trace.from);
  const pathEnd = trace && backgroundModel.nodes.find((n) => n.id === trace.to);
  useEffect(() => {
    if (trace?.from !== undefined && !pathStart) setTrace({});
    else if (trace?.to !== undefined && !pathEnd) setTrace({ from: trace.from });
  }, [trace, pathStart, pathEnd]);
  const lastView = useRef<string>("");
  useEffect(() => {
    if (!onViewChange) return;
    const from = pathStart && viewKey(pathStart);
    const to = pathEnd && viewKey(pathEnd);
    const view: GraphViewSettings = {
      layout,
      perspective,
      direction,
      hiddenLabels: [...state.hiddenLabels],
      relation,
      accent,
      trace:
        from && (!pathEnd || to) ? { from, to, cards, overlay: overlayOn, comparing } : undefined,
    };
    const key = JSON.stringify(view);
    if (lastView.current === key) return;
    lastView.current = key;
    onViewChange(view);
  }, [
    layout,
    perspective,
    direction,
    state.hiddenLabels,
    relation,
    accent,
    pathStart,
    pathEnd,
    cards,
    overlayOn,
    comparing,
    onViewChange,
  ]);
  const paths = useMemo(
    () => (pathStart && pathEnd ? tracePaths(backgroundModel, pathStart.id, pathEnd.id) : []),
    [backgroundModel, pathStart, pathEnd],
  );
  useEffect(() => {
    if (paths.length < 2) {
      setComparing(false);
      setOverlayOn(false);
    }
  }, [paths.length]);
  const path = paths.find((p) => p.key === trace?.route) ?? paths[0];
  // Keep the underlying drawing intact for comparing alternatives. The
  // handle, toolbar and inspector describe only the current presentation.
  const finderOrigin = fullModel.nodes.find((n) => n.id === finding);
  const showCards = !finderOrigin && cards && !!path;
  const visibleModel = useMemo(
    () =>
      !showCards || !path
        ? backgroundModel
        : {
            ...backgroundModel,
            nodes: path.steps.map((step) => step.node),
            links: path.steps.flatMap((step) => (step.via ? [step.via] : [])),
          },
    [showCards, path, backgroundModel],
  );
  const chooseVisible = showCards ? inspect : selectNode;
  const kindOf = (n: GraphNode) => styleMap.nameForLabel(primaryLabel(n));
  const snapshot = path && pathHelp ? pathSnapshot(path, captionOf, kindOf) : undefined;
  useEffect(() => {
    if (!path) setCards(false);
  }, [path]);
  useEffect(() => {
    if (!pendingPath || pendingPath.data === data) return;
    const { from, to } = pendingPath;
    setPendingPath(undefined);
    if (
      !visibleModel.nodes.some((n) => n.id === to) ||
      !visibleModel.nodes.some((n) => n.id === from)
    ) {
      setPathNotice("This path is outside the drawing limit. Open a smaller graph and retry.");
      return;
    }
    setTrace({ from, to });
    if (pendingPath.available) alternatives.search(from, to, pendingPath.available);
  }, [pendingPath, data, visibleModel, alternatives]);
  function connect(to: string, slice: GraphPayload, available?: GraphPayload) {
    if (!finderOrigin) return;
    const from = finderOrigin.id;
    const loaded = new Set(data.edges.map((e) => e.id));
    if (!fullModel.nodes.some((n) => n.id === to) && data.nodes.some((n) => n.id === to)) {
      setFinding(undefined);
      setPathNotice(
        "This destination is outside the drawing limit. Open a smaller graph and retry.",
      );
      return;
    }
    if (slice.truncated) setPathNotice("Search limits reached. More paths may exist.");
    const fresh = slice.edges.some((e) => !loaded.has(e.id));
    if (fresh) {
      if (!expansionSource || expansionSource.add(slice) === false) return;
      setPendingPath({ from, to, data, available });
    } else {
      setTrace({ from, to });
      if (available) alternatives.search(from, to, available);
    }
    rememberPath();
    setFinding(undefined);
    setCards(false);
    setPreview(undefined);
    leaveFocus();
    state.clearSelection();
    state.setQuery("");
    setPerspective(slice.edges.some(isStructure) ? "all" : "connections");
  }

  /**
   * Report changes, and ONLY changes.
   *
   * A host almost always passes these as inline arrows, so their identity is
   * new on every render and an effect that lists them as dependencies re-runs
   * every render — firing "the selection changed" when it did not. That is
   * fine until a listener writes to a store the host also reads, at which
   * point the notification causes the render that causes the notification.
   * (It did: routing the selection into the chat context deadlocked the panel
   * with "Maximum update depth exceeded" the moment a node was selected.)
   *
   * Debouncing or stabilising callbacks host-side would paper over it. The
   * component's own contract is the right place to hold the line: a change
   * callback fires when the value changes.
   */
  /**
   * Identity is not enough to say the selection is unchanged.
   *
   * `reconcileGraphModel` refreshes a node's `labels`/`caption`/`properties`
   * IN PLACE, precisely so the simulation keeps its position — so after a
   * merge that rewrote the selected node, the object is the same object with
   * different data. The drawer re-rendered and showed the new values; the
   * listener never fired, and `syncGraphSelectionContext` snapshots
   * `properties` into the chat context, so the agent went on answering about
   * "this node" from the values before the write.
   *
   * Comparing the VALUE keeps the loop-prevention this guard exists for — it
   * changes only when the data actually changes — while noticing that case.
   * Held as a value rather than a serialized signature so nothing stringifies
   * a node\'s whole property bag on every render, and so a `bigint` property
   * cannot collide with the string of its own digits.
   */
  const selectionValue = selection.node
    ? [
        selection.node.id,
        selection.node.labels ?? [],
        selection.node.caption ?? null,
        selection.node.workspaceName ?? null,
        selection.node.hasMoreConnections ?? null,
        selection.node.details ?? [],
        selection.node.properties ?? {},
      ]
    : null;
  const edgeValue = selection.edge
    ? {
        ...selection.edge,
        source: endpointId(selection.edge.source) ?? "",
        target: endpointId(selection.edge.target) ?? "",
      }
    : null;
  const notifiedEdge = useRef(edgeValue);
  useEffect(() => {
    if (deepEqual(notifiedEdge.current, edgeValue)) return;
    notifiedEdge.current = edgeValue;
    onEdgeSelectionChange?.(edgeValue);
  });
  const notifiedSelection = useRef(selectionValue);
  useEffect(() => {
    if (deepEqual(notifiedSelection.current, selectionValue)) return;
    notifiedSelection.current = selectionValue;
    onSelectionChange?.(selection.node);
    // Deliberately runs on EVERY render, gated by the comparison above rather
    // than by a dependency list. The case this exists to catch is
    // `reconcileGraphModel` refreshing the selected node IN PLACE — the object
    // is identical, so no dependency can see it; only re-reading the value can.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  /**
   * How much of the canvas the details drawer covers.
   *
   * Framing reads this so a node is centred in what the user can SEE. Zero
   * whenever the drawer is closed, so an inline card is unaffected.
   */
  const showsInspector = hasExplorer && Boolean(selection.node || selection.edge);

  /**
   * Matches AMONG THE DRAWN NODES.
   *
   * `matchedIds` is computed from the payload, which is what the canvas needs
   * — it dims by id and only ever paints visible nodes anyway. The toolbar is
   * different: it states a number to the user. Counting the payload let it
   * report "1 match" with every node on screen dimmed and nothing found,
   * whenever the only hit was one the render cap dropped or the legend hid.
   */
  const visibleMatchCount = useMemo(() => {
    if (state.matchedIds.size === 0) return 0;
    return visibleModel.nodes.reduce(
      (count, node) => (state.matchedIds.has(node.id) ? count + 1 : count),
      0,
    );
  }, [state.matchedIds, visibleModel.nodes]);
  const inspectorInset = showsInspector ? Math.min(inspectorWidth, size.width * 0.85) : 0;
  const selectionDrawn = visibleModel.nodes.some((node) => node.id === selection.node?.id);
  useEffect(() => {
    if (!selection.node || !selectionDrawn || !hasExplorer) return;
    const id = selection.node.id;
    let cancelled = false;
    afterDrawer(() => {
      if (!cancelled) canvasRef.current?.reveal(id);
    });
    return () => {
      cancelled = true;
    };
  }, [selection.node?.id, selectionDrawn, variant, inspectorInset]);

  const notifiedQuery = useRef(state.query);
  useEffect(() => {
    if (notifiedQuery.current === state.query) return;
    notifiedQuery.current = state.query;
    onQueryChange?.(state.query);
  }, [state.query, onQueryChange]);

  // Same shape, same reason: hosts pass an inline arrow, so the change has to
  // be detected from the VALUE. Sorted so a Set rebuilt in a different order
  // is not reported as a change.
  const hiddenLabels = useMemo(
    () => [...state.hiddenLabels].sort().join("\u0000"),
    [state.hiddenLabels],
  );
  const notifiedHidden = useRef(hiddenLabels);
  useEffect(() => {
    if (notifiedHidden.current === hiddenLabels) return;
    notifiedHidden.current = hiddenLabels;
    onFilterChange?.(hiddenLabels.length === 0 ? [] : hiddenLabels.split("\u0000"));
  }, [hiddenLabels, onFilterChange]);

  /**
   * Everything the handle answers from, refreshed every render.
   *
   * The handle itself must be ONE object for the life of the view.
   * `GraphPanel` stores `handleRef.current` in the workspace when it connects
   * and reconnects only on a payload, title or visibility change — so a handle
   * rebuilt whenever the view state changed left the workspace, and every
   * client tool through it, holding a closure over the view as it was when the
   * panel opened. `graph_get_view` would answer without the search the user
   * had since typed; `graph_select_node` would accept a node hidden after
   * connection. Nothing surfaced it, because a merge changes the payload and
   * so happens to reconnect.
   *
   * `useGraphViewState` returns a fresh object literal every render, which is
   * what made `state` in a dependency list mean "every render".
   */
  function applyFilter(filter: GraphViewFilter) {
    const normalize = (value: string) => value.trim().toLowerCase();
    const available = [...new Set(data.nodes.map(primaryLabel))];
    const chosen = new Set<string>();
    for (const type of filter.nodeTypes ?? []) {
      const expected = normalize(type);
      const matches = available.filter((label) =>
        [label, styleMap.nameForLabel(label)].some((value) => normalize(value) === expected),
      );
      if (!matches.length) return { error: `Unknown node type "${type}".` };
      for (const label of matches) chosen.add(label);
    }
    const requested = filter.relationship && normalize(filter.relationship);
    const relationships = [...new Set(data.edges.map((edge) => edge.type ?? ""))].filter(
      (type) =>
        requested &&
        [type, relationshipName({ type })].some((value) => normalize(value) === requested),
    );
    if (requested && relationships.length !== 1)
      return { error: `Choose an unambiguous relationship type for "${filter.relationship}".` };
    if (filter.direction && filter.direction !== "both" && !entry && !focus)
      return { error: "Choose a start node before filtering by direction." };
    if (filter.reset) resetFilters();
    if (filter.nodeTypes)
      state.setHiddenLabels(
        new Set(chosen.size ? available.filter((label) => !chosen.has(label)) : []),
      );
    if (filter.perspective) setPerspective(filter.perspective);
    if (filter.relationship !== undefined) setRelation(requested ? "#" + relationships[0] : "");
    if (filter.direction) setDirection(filter.direction);
    return {};
  }

  const filters = { direction, perspective, relationship: relation };
  const live = useRef({
    model,
    visibleModel,
    state,
    selectNode: chooseVisible,
    applyFilter,
    filters,
  });
  // Assigned during render on purpose: the handle's methods are only ever
  // called imperatively — by the host, or by a client tool the agent ran —
  // never while rendering, so there is nothing here to tear. Deferring it to
  // an effect would leave the handle a render behind instead.
  live.current = { model, visibleModel, state, selectNode: chooseVisible, applyFilter, filters };

  useImperativeHandle(
    handleRef,
    () => ({
      zoomToFit: (durationMs) => canvasRef.current?.zoomToFit(durationMs),
      centerOn: (nodeId, durationMs) =>
        afterDrawer(() => canvasRef.current?.centerOn(nodeId, durationMs)),
      reveal: (nodeId, durationMs) =>
        afterDrawer(() => canvasRef.current?.reveal(nodeId, durationMs)),
      search: (term) => live.current.state.setQuery(term),
      filter: (filter) => live.current.applyFilter(filter),
      select: (nodeId) => {
        const { visibleModel: drawn, selectNode: choose } = live.current;
        if (nodeId === null) {
          choose(null);
          return true;
        }
        // The DRAWN nodes: a label hidden in the legend is as absent from the
        // canvas as one the render cap dropped, and reporting success for it
        // opens a drawer describing something invisible.
        const node = drawn.nodes.find((n) => n.id === nodeId) ?? null;
        if (node) choose(node);
        return node !== null;
      },
      unpinAll: () => live.current.state.unpinAll(),
      getViewState: () => {
        const { state, visibleModel, model } = live.current;
        return {
          selection: state.selection.node,
          // A legend filter is a view toggle, not a deletion, so hiding a
          // selected node\'s label does NOT clear the selection — the drawer
          // stays open and its properties are still on screen, which is what
          // the user is reading. But `nodes` below excludes it, so reporting
          // the selection bare made this result contradict itself. Saying
          // whether it is drawn is what lets the agent be precise: "selected,
          // though its label is hidden" rather than a node that is somehow both
          // selected and absent.
          selectionDrawn: state.selection.node
            ? visibleModel.nodes.some((node) => node.id === state.selection.node?.id)
            : false,
          query: state.query,
          hiddenLabels: [...state.hiddenLabels],
          filters: live.current.filters,
          nodes: visibleModel.nodes,
          // Normalised, because force-graph REPLACES a link's `source`/`target`
          // with the node objects once it has run — so handing these out raw
          // put whole simulation objects, mutable layout fields and all, where
          // a caller expects an id.
          edges: visibleModel.links.map((link) => ({
            ...(link as unknown as GraphEdge),
            source: endpointId(link.source) ?? "",
            target: endpointId(link.target) ?? "",
          })),
          selectedEdge: state.selection.edge
            ? {
                ...state.selection.edge,
                source: endpointId(state.selection.edge.source) ?? "",
                target: endpointId(state.selection.edge.target) ?? "",
              }
            : null,
          lossy: model.lossy,
        };
      },
    }),
    // Empty ON PURPOSE — see `live` above. One handle for the life of the
    // view; everything it answers from is read at call time.
    [],
  );

  // `forceTable` is the print path; `tableRequested` is the user asking, from
  // the toolbar; `noCanvas` is the environment having nothing to draw on.
  const noCanvas = !hasUsableCanvas();
  const useTable = forceTable || noCanvas || tableRequested;
  const isEmpty = model.nodes.length === 0;
  const [excluded, setExcluded] = useState<string>();
  const omitted = comparing && paths.length === 3 && excluded !== path?.key ? excluded : undefined;
  const compared = useMemo(() => paths.filter((p) => p.key !== omitted), [paths, omitted]);
  const navigation = useExplorationHistory(
    {
      layout,
      perspective,
      direction,
      relation,
      accent,
      hidden: [...state.hiddenLabels],
      marks: [...marks],
      history,
      // Record the same settled state as the endpoint and path validation
      // effects, even on the first render after a label/filter change.
      trace:
        trace?.from !== undefined && !pathStart
          ? {}
          : trace?.to !== undefined && !pathEnd
            ? { from: trace.from }
            : trace,
      cards: !!path && cards,
      overlayOn: paths.length > 1 && overlayOn,
      comparing: paths.length > 1 && comparing,
      excluded: omitted,
    },
    (v) => {
      setFinding(undefined);
      setPendingPath(undefined);
      setPathNotice("");
      setPreview(undefined);
      state.clearSelection();
      state.setQuery("");
      setLayout(v.layout);
      setPerspective(v.perspective);
      setDirection(v.direction);
      setRelation(v.relation);
      setAccent(v.accent);
      state.setHiddenLabels(new Set(v.hidden));
      setMarks(new Set(v.marks));
      setHistory(v.history);
      setTrace(v.trace);
      setCards(v.cards);
      setOverlayOn(v.overlayOn);
      setComparing(v.comparing);
      setExcluded(v.excluded);
    },
    hasExplorer && !finderOrigin && !pendingPath,
    JSON.stringify([entryId, original.nodes[0]?.id]),
    (current) =>
      (Array.isArray(initialHistory) ? initialHistory.slice(-12) : []).flatMap((value) => {
        const restored = restoreView(data, value);
        if (value?.trace && !restored.trace) return [];
        // Seed only states that survive the same filters, model cap and
        // route checks used when navigating. A normalized edit loses Forward.
        if (restored.trace) {
          const { from, to } = restored.trace;
          const visible = project(
            data,
            entryId,
            undefined,
            {
              direction: entryId ? restored.direction : "both",
              perspective: restored.perspective ?? "all",
            },
            restored.relation,
          );
          const ids = new Set(visible.nodes.map((n) => n.id));
          const nodes = original.nodes.filter(
            (n) => ids.has(n.id) && !restored.hiddenLabels.includes(primaryLabel(n)),
          );
          if (!nodes.some((n) => n.id === from)) return [];
          if (to) {
            const edges = new Set(visible.edges.map((e) => e.id));
            const links = original.links.filter((e) => edges.has(e.id));
            const count = tracePaths({ nodes, links }, from, to, 2).length;
            if (!count) return [];
            if (count < 2) restored.overlay = restored.comparing = false;
          }
        }
        return [
          {
            ...current,
            layout: restored.layout,
            perspective: restored.perspective ?? ("all" as const),
            direction: restored.direction,
            relation: restored.relation,
            accent: restored.accent,
            hidden: restored.hiddenLabels,
            trace: restored.trace,
            cards: restored.cards,
            comparing: restored.comparing,
            overlayOn: restored.overlay,
          },
        ];
      }),
  );
  const overlay = useMemo(
    () =>
      overlayOn && !cards && !useTable && paths.length > 1
        ? routeOverlay(compared, theme, paths)
        : undefined,
    [overlayOn, cards, useTable, paths, theme, compared],
  );
  const available = new Map(data.nodes.map((n) => [n.id, n]));
  const recent = trail.filter((t) => available.has(t.from) && available.has(t.to));
  function rememberPath() {
    if (!path || !pathStart || !pathEnd) return;
    const entry = {
      from: pathStart.id,
      to: pathEnd.id,
      route: path.key,
      cards,
      overlay: overlayOn,
      comparing,
    };
    setTrail((list) =>
      [entry, ...list.filter((t) => t.route !== entry.route || t.from !== entry.from)].slice(0, 12),
    );
  }
  function renderExpansion(node: GraphNode, close: () => void, quick = false) {
    return (
      expansionSource && (
        <GraphExpand
          onDiscover={recordDiscovery}
          key={node.id}
          node={node}
          base={data}
          captionKeys={styling?.captionKeys}
          initial={{
            direction: !quick && node.id === (focusId ?? entryId) ? direction : "both",
            perspective: quick || perspective === "all" ? "connections" : perspective,
          }}
          source={expansionSource}
          onClose={close}
          onAdded={(slice) => {
            close();
            if (focus && focus.id !== node.id) leaveFocus();
            else clearNarrowing();
            // Never expose the entire document tree after adding a citation.
            // Widen only when the user explicitly adds another category.
            if (
              perspective !== "all" &&
              slice.edges.some((edge) => isStructure(edge) !== (perspective === "structure"))
            )
              setPerspective("all");
          }}
        />
      )
    );
  }
  function explore(node: GraphNode) {
    setPendingPath(undefined);
    setPathNotice("");
    setFinding(node.id);
  }
  function restore(index: number) {
    const target = recent[index];
    if (!target) return;
    rememberPath();
    leaveFocus();
    setPerspective("all");
    setPreview(undefined);
    state.clearSelection();
    state.setQuery("");
    setFinding(undefined);
    setPendingPath(undefined);
    setPathNotice("");
    setTrace({ from: target.from, to: target.to, route: target.route });
    setCards(target.cards);
    setComparing(target.comparing);
    setOverlayOn(target.overlay);
  }

  const showPerspectives =
    showControls && hasExplorer && (entry || focus || fullModel.nodes.length > 0 || marks.size > 0);
  const toolbar = (
    <GraphToolbar
      query={state.query}
      onQueryChange={state.setQuery}
      matchCount={visibleMatchCount}
      // The DRAWN graph, like every other count on this screen. Reading the
      // capped-but-unfiltered model meant switching a label off left the
      // toolbar saying "2 nodes · 1 rels" beside a canvas showing one node
      // and no relationships.
      nodeCount={visibleModel.nodes.length}
      edgeCount={visibleModel.links.length}
      onZoomToFit={() => canvasRef.current?.zoomToFit()}
      onReheat={() => canvasRef.current?.reheat()}
      onFullscreen={
        onFullscreen ?? (container?.requestFullscreen ? () => void toggleFullscreen() : undefined)
      }
      fullscreen={isFullscreen ?? fullscreen}
      pinnedCount={state.pinnedIds.size}
      onUnpinAll={state.unpinAll}
      showsTable={useTable}
      // No control where there is no choice: a host that pinned the table
      // with `forceTable`, or an environment with no canvas to go back to.
      onToggleTable={
        forceTable || noCanvas
          ? undefined
          : () => {
              setCards(false);
              setFinding(undefined);
              setTableRequested((shown) => !shown);
            }
      }
      canGroup={canGroup}
      layout={useTable ? undefined : layout}
      onLayoutChange={(next) => {
        setLayoutNotice(null);
        setLayout(next);
      }}
      className="shrink-0"
    />
  );
  const perspectives = showPerspectives && (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {navigation}
      <GraphPerspectives
        counts={totals}
        perspective={perspective}
        change={(next) => {
          setPerspective(next);
          setRelation("");
        }}
        direction={direction}
        orient={entry || focus ? setDirection : undefined}
        anchor={focus ? captionOf(focus) : undefined}
        back={travel(history.index - 1)}
        forward={travel(history.index + 1)}
        exit={leaveFocus}
      />
      {entry && (
        <button
          type="button"
          className="max-w-64 truncate rounded-md bg-accent px-2 py-1 font-medium text-accent-foreground"
          title={captionOf(entry)}
          onClick={() => {
            if (focus) leaveFocus();
            if (state.hiddenLabels.has(primaryLabel(entry))) state.toggleLabel(primaryLabel(entry));
            selectNode(entry);
            afterDrawer(() => canvasRef.current?.centerOn(entry.id));
          }}
        >
          ◎ Start · {captionOf(entry)}
        </button>
      )}
      <button
        type="button"
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2 font-medium hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        aria-pressed={!!trace}
        title="Trace a path through visible connections in either direction"
        onClick={() => {
          if (trace) return setTrace(undefined);
          const selected = selectionDrawn ? selection.node?.id : undefined;
          const origin = [focusId, entryId, selected].find((id) =>
            visibleModel.nodes.some((n) => n.id === id),
          );
          setTrace({ from: origin, to: selected !== origin ? selected : undefined });
        }}
      >
        <Route className="size-3.5" /> Trace path
      </button>
      <button
        type="button"
        className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 font-medium hover:bg-accent aria-pressed:bg-accent"
        aria-pressed={!!finderOrigin}
        disabled={!visibleModel.nodes.length}
        onClick={() => {
          const origin =
            (selectionDrawn && selection.node) ||
            pathStart ||
            focus ||
            visibleModel.nodes.find((n) => n.id === entryId) ||
            visibleModel.nodes[0];
          setFinding(finderOrigin ? undefined : origin?.id);
          setPathNotice("");
          setPendingPath(undefined);
        }}
      >
        <Network className="size-3.5" /> Find connections
      </button>
      {recent.length > 0 && !finderOrigin && (
        <>
          <button
            type="button"
            className="h-7 rounded-md border px-2 hover:bg-accent"
            title={captionOf(available.get(recent[0]!.to)!)}
            onClick={() => restore(0)}
          >
            Previous path
          </button>
          <GraphDropdown
            label="Path history"
            value=""
            className="max-w-40"
            options={[
              { value: "", label: "History · " + recent.length },
              ...recent.map((t, i) => ({
                value: String(i),
                label: captionOf(available.get(t.from)!) + " → " + captionOf(available.get(t.to)!),
              })),
            ]}
            onChange={(v) => {
              if (v) restore(Number(v));
            }}
          />
        </>
      )}
      {types.size > 1 && (
        <GraphDropdown
          label="Filter relationships"
          value={relation}
          className="max-w-56"
          onChange={(value) => {
            setRelation(value);
            if (value) setPerspective("all");
          }}
          options={[
            { value: "", label: "All relationships" },
            ...[...types].map(([type, count]) => ({
              value: "#" + type,
              label: (type ? relationshipName({ type }) : "Untyped") + " · " + count,
            })),
            ...[...types.keys()].map((type, i) => ({
              value: "!" + type,
              label: "All except " + (type ? relationshipName({ type }) : "Untyped"),
              separator: i === 0,
            })),
          ]}
        />
      )}
      {(counts.size > 1 || accent) && (
        <GraphDropdown
          label="Highlight node type"
          value={accent}
          className="max-w-48"
          onChange={setAccent}
          options={[
            { value: "", label: "Highlight type…" },
            ...[...counts.keys()].map((value) => ({
              value,
              label: styleMap.nameForLabel(value),
            })),
          ]}
        />
      )}
      {(marks.size > 0 || accent) && (
        <button
          type="button"
          className="underline"
          onClick={() => {
            setMarks(new Set());
            setAccent("");
          }}
        >
          Clear highlights
        </button>
      )}
    </div>
  );
  const legend = (
    <GraphLegend
      styleMap={styleMap}
      counts={counts}
      hiddenLabels={state.hiddenLabels}
      onToggleLabel={state.toggleLabel}
      onShowAll={state.showAllLabels}
      className="shrink-0 pt-2"
    />
  );

  const pathControls = hasExplorer &&
    !finderOrigin &&
    (trace || pathNotice || alternatives.status) && (
      <div
        ref={setPathControlsHost}
        className="pointer-events-auto z-20 max-h-[55%] shrink-0 space-y-2 overflow-y-auto border-b bg-background p-2"
      >
        {alternatives.status}
        {pathNotice && (
          <button
            type="button"
            className="text-xs text-muted-foreground"
            onClick={() => setPathNotice("")}
          >
            {pathNotice} ×
          </button>
        )}
        {trace && (
          <GraphPathBar
            compact={!showControls}
            actions={
              showControls &&
              path && (
                <>
                  {paths.length > 1 && (
                    <GraphDropdown
                      label="Alternative paths"
                      value={path.key}
                      className="max-w-64"
                      options={paths.map((p, i) => ({
                        value: p.key,
                        label:
                          "Path " +
                          (i + 1) +
                          " of " +
                          paths.length +
                          " · " +
                          p.edges.size +
                          (p.edges.size === 1 ? " hop" : " hops") +
                          (p.structural ? " · structure" : "") +
                          (p.steps.length > 2 ? " via " + captionOf(p.steps[1]!.node) : ""),
                      }))}
                      onChange={(route) => {
                        setTrace({ ...trace, route });
                        state.clearSelection();
                      }}
                    />
                  )}
                  {paths.length > 1 && (
                    <button
                      type="button"
                      aria-expanded={comparing}
                      onClick={() => {
                        setComparing(!comparing);
                        setExcluded(undefined);
                        if (!comparing) {
                          setOverlayOn(true);
                          setCards(false);
                          state.clearSelection();
                        }
                      }}
                      className="h-7 rounded-md border bg-background px-2 font-medium hover:bg-accent aria-expanded:bg-primary aria-expanded:text-primary-foreground"
                    >
                      Compare paths
                    </button>
                  )}
                  <button
                    type="button"
                    aria-pressed={cards}
                    onClick={() => {
                      setCards(!cards);
                      state.clearSelection();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2 hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  >
                    <PanelsTopLeft className="size-3.5" />
                    Path only
                  </button>
                  {paths.length > 1 && !useTable && (
                    <button
                      type="button"
                      aria-pressed={!!overlay}
                      className="h-7 rounded-md border bg-background px-2 hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                      onClick={() => {
                        setCards(false);
                        setOverlayOn(!overlay);
                        state.clearSelection();
                      }}
                    >
                      Overlay
                    </button>
                  )}
                  <button
                    type="button"
                    className="h-7 rounded-md border bg-background px-2 hover:bg-accent"
                    onClick={() =>
                      explore(
                        path.steps.find((s) => s.node.id === selection.node?.id)?.node ?? pathEnd!,
                      )
                    }
                  >
                    Explore further
                  </button>
                  {snapshot ? (
                    pathHelp?.(snapshot)
                  ) : pathHelp ? (
                    <span>Choose a shorter path to explain.</span>
                  ) : null}
                </>
              )
            }
            path={path}
            start={pathStart}
            end={pathEnd}
            captionOf={captionOf}
            color={(node) => styleMap.colorForLabel(primaryLabel(node))}
            inspect={(node) => {
              inspect(node);
              afterDrawer(() => canvasRef.current?.centerOn(node.id));
            }}
            selected={selectionDrawn ? (selection.node ?? undefined) : undefined}
            restart={() => setTrace({ from: selection.node?.id })}
            swap={() => setTrace({ from: trace.to, to: trace.from, route: path?.key })}
            fit={
              cards || useTable || !path
                ? undefined
                : () => canvasRef.current?.fitPath(overlay?.nodes ?? path.nodes)
            }
            close={() => {
              rememberPath();
              setTrace(undefined);
            }}
          />
        )}
        {overlay && (
          <div
            role="group"
            aria-label="Path overlay"
            className="flex flex-wrap items-center gap-1 text-xs"
          >
            {paths.map((p, i) =>
              p.key === omitted ? null : (
                <button
                  type="button"
                  key={p.key}
                  aria-pressed={p.key === path?.key}
                  className="inline-flex items-center gap-2 rounded-md border px-2 py-1 hover:bg-accent aria-pressed:bg-accent aria-pressed:font-semibold"
                  onClick={() => {
                    setTrace({ ...trace, route: p.key });
                    state.clearSelection();
                  }}
                >
                  <span
                    className="h-1 w-5 rounded-full"
                    style={{ backgroundColor: overlay.colors[i] }}
                  />
                  Path {i + 1} · {p.edges.size}
                </button>
              ),
            )}
            <span className="inline-flex items-center gap-2 px-2 text-muted-foreground">
              <span className="h-0.5 w-5 bg-foreground" />
              Shared segments
            </span>
          </div>
        )}
        {comparing && path && paths.length > 1 && trace && (
          <PathComparison
            paths={paths}
            omitted={omitted}
            omit={(key) => {
              setExcluded(key);
              setCards(false);
              setOverlayOn(true);
              if (key === path.key)
                setTrace({ ...trace, route: paths.find((p) => p.key !== key)?.key });
            }}
            colors={overlay?.colors}
            active={path}
            caption={captionOf}
            kind={kindOf}
            color={(node) => styleMap.colorForLabel(primaryLabel(node))}
            select={(route) => {
              setTrace({ ...trace, route });
              state.clearSelection();
            }}
            close={() => setComparing(false)}
          />
        )}
      </div>
    );

  return (
    <div
      ref={setContainer}
      className={cn(
        "flex min-h-0 flex-col gap-2 bg-background text-foreground",
        fullscreen && "p-4",
        className,
      )}
      style={fixedDrawingHeight ? undefined : { height }}
    >
      {embedded && (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 gap-1.5 px-2"
            aria-expanded={controlsExpanded}
            onClick={() => setControlsExpanded((expanded) => !expanded)}
          >
            <SlidersHorizontal aria-hidden="true" />
            Graph controls
            <ChevronDown
              aria-hidden="true"
              className={cn("opacity-60", controlsExpanded && "rotate-180")}
            />
          </Button>
          {!showControls && (
            <span className="truncate pr-2 text-xs text-muted-foreground">
              {visibleModel.nodes.length} {visibleModel.nodes.length === 1 ? "node" : "nodes"}
              {" · "}
              {visibleModel.links.length} {visibleModel.links.length === 1 ? "link" : "links"}
            </span>
          )}
        </div>
      )}
      {embedded
        ? showControls && (
            <div
              className={cn(
                "flex shrink-0 flex-col gap-2",
                !fixedDrawingHeight && "max-h-[min(8rem,34%)] overflow-y-auto",
              )}
            >
              {toolbar}
              {perspectives}
              {legend}
            </div>
          )
        : toolbar}
      {layoutNotice && (
        <p role="status" className="text-muted-foreground shrink-0 pt-1 text-xs">
          {layoutNotice}
        </p>
      )}

      {fullscreenError && (
        <p role="alert" className="text-sm text-destructive">
          Fullscreen could not open. Please try again.
        </p>
      )}
      {!embedded && perspectives}
      {data.edges.length > 0 && filtered.edges.length === 0 && (
        <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          No loaded links match this view.
          <button type="button" className="underline" onClick={resetFilters}>
            Reset filters
          </button>
        </div>
      )}
      {!embedded && legend}

      {(model.lossy || data.truncated) && (
        <GraphLossNotice
          loss={model.loss}
          truncatedByProducer={data.truncated}
          page={model.loss.cappedNodes || model.loss.cappedEdges ? undefined : neighbourhoodPage}
          className="shrink-0"
        />
      )}

      {/* The drawer lives INSIDE this box, over the canvas. Beside it, the
          details rail would take its width from the graph for as long as
          anything is selected — so the click that means "show me more" would
          also be the click that shrinks what you are looking at. */}
      <div
        className={cn("flex min-h-0", fixedDrawingHeight ? "shrink-0" : "flex-1")}
        style={fixedDrawingHeight ? { height } : undefined}
      >
        <div
          ref={setCanvasHost}
          className="border-border bg-background relative min-h-0 flex-1 overflow-hidden rounded-lg border"
        >
          <div className={cn("absolute inset-0", showCards && "invisible")} inert={showCards}>
            {isEmpty ? (
              <GraphEmptyState />
            ) : !useTable ? (
              // `role="img"` wraps the CANVAS ONLY. ARIA exposes the descendants
              // of an image as presentational, so with this on the box that also
              // holds `GraphInspector`, selecting a node deleted the whole
              // drawer — its dialog, its property rows, its Pin/Freeze/Expand
              // controls — from the accessibility tree, at exactly the moment
              // the user asked to inspect something.
              //
              // The canvas itself genuinely is one opaque element to a screen
              // reader: the nodes and relationships are pixels, and no labelling
              // changes that. So the region says what it holds and where the
              // readable form is; the toolbar's button is what gets you there.
              <div
                onWheelCapture={() => canvasRef.current?.cancelAutoFit()}
                onPointerDownCapture={() => canvasRef.current?.cancelAutoFit()}
                className="absolute inset-0"
              >
                <Suspense fallback={<GraphEmptyState message="Loading graph…" />}>
                  {size.width > 0 && size.height > 0 && (
                    <GraphCanvas
                      imageLabel={
                        // Same numbers the sighted user is given, for the same reason.
                        `Graph: ${visibleModel.nodes.length} nodes, ${visibleModel.links.length} relationships. ` +
                        `Use "Show as a table" for a readable version.`
                      }
                      preview={
                        hasExplorer && canvasHost && !showCards
                          ? {
                              explore,
                              inspect: (node) => {
                                setFinding(undefined);
                                inspect(node);
                              },
                              connectionStartId: finderOrigin?.id,
                              resolveAppLink,
                              workspaceForNode,
                            }
                          : undefined
                      }
                      quickExpand={expansionSource ? renderExpansion : undefined}
                      summaries={summaries}
                      more={more}
                      entryId={entry?.id}
                      highlights={frontier?.nodes ?? overlay?.nodes ?? path?.nodes ?? highlights}
                      routeInk={frontier ? undefined : overlay?.ink}
                      activeEdges={frontier ? undefined : overlay && path?.edges}
                      pathEdges={frontier?.edges ?? overlay?.edges ?? path?.edges}
                      simulation={layout === "force" || grouping ? fullModel : model}
                      regions={grouping?.regions}
                      model={model}
                      styleMap={styleMap}
                      theme={theme}
                      state={{
                        ...state,
                        selectNode: finderOrigin
                          ? (node) => setFinding(node?.id)
                          : overlay
                            ? inspect
                            : selectNode,
                      }}
                      width={size.width}
                      height={size.height}
                      onExpandNode={requestExpand}
                      insetRight={finderOrigin ? finderWidth(size.width) : inspectorInset}
                      insetTop={pathControlsHost ? pathControlsSize.height : 0}
                      handleRef={canvasRef}
                      reducedMotion={reducedMotion}
                      layout={layout}
                      clickShowsDetails={hasExplorer && !finderOrigin}
                      onLayoutUnavailable={() => {
                        setLayout("force");
                        setLayoutNotice(
                          "This graph has a cycle, so it cannot be drawn as a hierarchy. Showing the force layout.",
                        );
                      }}
                    />
                  )}
                </Suspense>
              </div>
            ) : null}
          </div>
          {/* Keep the canvas measured against the whole host. Path controls
              and drawers share a separate layer so tracing cannot resize it. */}
          <div className="pointer-events-none absolute inset-0 flex flex-col">
            {pathControls}
            <div className="relative min-h-0 flex-1">
              {!isEmpty && useTable && (
                <div
                  className={cn("pointer-events-auto absolute inset-0", showCards && "invisible")}
                  inert={showCards}
                >
                  <GraphTable
                    highlights={path?.nodes ?? highlights}
                    pathEdges={path?.edges}
                    model={visibleModel}
                    styleMap={styleMap}
                    onSelectNode={selectNode}
                    onSelectEdge={state.selectEdge}
                    className="h-full"
                  />
                </div>
              )}
              {finderOrigin ? (
                <ConnectionFinder
                  onFrontier={setFrontier}
                  width={size.width}
                  onDiscover={recordDiscovery}
                  key={finderOrigin.id}
                  origin={finderOrigin}
                  changeStart={setFinding}
                  captionKeys={styling?.captionKeys}
                  source={expansionSource}
                  base={data}
                  caption={captionOf}
                  kind={kindOf}
                  close={() => setFinding(undefined)}
                  choose={connect}
                />
              ) : cards && path ? (
                <PathCards
                  path={path}
                  caption={captionOf}
                  kind={kindOf}
                  color={(node) => styleMap.colorForLabel(primaryLabel(node))}
                  inspect={inspect}
                  selected={selection.node?.id}
                  inset={inspectorInset}
                />
              ) : null}
              {showsInspector && !finderOrigin && (
                <GraphInspector
                  workspaceForNode={workspaceForNode}
                  width={inspectorWidth}
                  maxWidth={size.width > 0 ? Math.min(640, size.width * 0.85) : 640}
                  onWidthChange={setInspectorWidth}
                  connections={
                    selection.node && selectionDrawn ? (
                      preview === selection.node.id && expansionSource ? (
                        renderExpansion(selection.node, () => setPreview(undefined))
                      ) : (
                        <GraphConnections
                          explore={() => explore(selection.node!)}
                          focused={focusId === selection.node.id}
                          onFocus={(node) =>
                            focusId === node.id ? leaveFocus() : navigateFocus(node)
                          }
                          color={(n) => styleMap.colorForLabel(primaryLabel(n))}
                          node={selection.node}
                          nodes={visibleModel.nodes}
                          links={visibleModel.links}
                          captionOf={captionOf}
                          onChoose={chooseVisible}
                          marked={marks.has(selection.node.id)}
                          onMark={() => {
                            const id = selection.node!.id;
                            setMarks((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(id)) next.add(id);
                              return next;
                            });
                          }}
                        />
                      )
                    ) : null
                  }
                  selection={selection}
                  colorForLabel={styleMap.colorForLabel}
                  nameForLabel={styleMap.nameForLabel}
                  resolveAppLink={resolveAppLink}
                  captionOf={captionOf}
                  onClose={state.clearSelection}
                  onExpandNode={
                    preview && preview === selection.node?.id ? undefined : requestExpand
                  }
                  onToggleFrozen={(node) => state.togglePinned(node.id)}
                  isFrozen={(node) => state.pinnedIds.has(node.id)}
                  actions={
                    selection.node && inspectorActions ? inspectorActions(selection.node) : null
                  }
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
