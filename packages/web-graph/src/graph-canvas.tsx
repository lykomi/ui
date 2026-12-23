import { paintRegions, type groupWorkspaces } from "./workspace-layout.ts";
import { NodePreview, type PreviewOptions } from "./node-preview.tsx";
import { isStructure } from "./exploration.ts";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import { relationshipName, primaryLabel, type GraphEdge, type GraphNode } from "./model.ts";
import {
  paintEdgeLabel,
  paintNode,
  paintNodePointerArea,
  truncateCaption,
  type PositionedLink,
  type PositionedNode,
} from "./graph-canvas-paint.ts";
import { edgeTooltip, nodeTooltip } from "./graph-tooltip.ts";
import {
  LabelTier,
  captionRect,
  createCaptionMeasurer,
  edgeLabelRect,
  nodeRect,
  placeLabels,
  type LabelCandidate,
} from "./caption-placement.ts";
import {
  endpointId,
  type EngineLink,
  type EngineNode,
  type GraphModel,
} from "./use-graph-model.ts";
import type { GraphStyleMap } from "./use-graph-styling.ts";
import type { GraphTheme } from "./theme.ts";
import type { GraphViewState } from "./use-graph-view-state.ts";
import { entryHierarchy, HIERARCHY_LEVEL_DISTANCE } from "./entry-hierarchy.ts";

/** Imperative controls the host can drive through a ref. */
export interface GraphCanvasHandle {
  /** Frame the whole graph. Padding is not a parameter: the fit has to
   *  account for the details drawer, which only the canvas knows about. */
  zoomToFit: (durationMs?: number) => void;
  fitPath: (ids: ReadonlySet<string>) => void;
  /** Bring a node to the centre of the area visible around the controls. */
  centerOn: (nodeId: string, durationMs?: number) => void;
  /**
   * Bring a node into view with the SMALLEST pan that does it, and not at all
   * if it is already comfortably visible.
   */
  reveal: (nodeId: string, durationMs?: number) => void;
  /** Re-run the force simulation from a hot state — the "untangle it" action. */
  reheat: () => void;
  /** Stop automatic framing after the user starts navigating the canvas. */
  cancelAutoFit: () => void;
}

export interface GraphCanvasProps {
  entryId?: string;
  imageLabel?: string;
  preview?: PreviewOptions;
  quickExpand?: (node: GraphNode, close: () => void, quick: boolean) => ReactNode;
  summaries?: ReadonlyMap<string, string>;
  more?: ReadonlySet<string>;
  highlights: ReadonlySet<string>;
  routeInk?: ReadonlyMap<string, string>;
  activeEdges?: ReadonlySet<string>;
  pathEdges?: ReadonlySet<string>;
  simulation?: GraphModel;
  regions?: ReturnType<typeof groupWorkspaces>["regions"];
  model: GraphModel;
  styleMap: GraphStyleMap;
  theme: GraphTheme;
  state: GraphViewState;
  width: number;
  height: number;
  onExpandNode?: (node: GraphNode) => void;
  /**
   * Pixels of the canvas's right edge covered by an overlay (the details
   * drawer). Framing has to know: a node centred under the drawer is a node
   * the user selected and then could not see.
   */
  insetRight?: number;
  /** Pixels covered by the path controls along the top edge of the canvas. */
  insetTop?: number;
  handleRef?: Ref<GraphCanvasHandle>;
  /** Skip the settle animation for `prefers-reduced-motion`. */
  reducedMotion?: boolean;
  /** How nodes are arranged; a hierarchy needs a graph without cycles. */
  layout?: GraphLayout;
  /** The graph has a cycle, so the hierarchy cannot be drawn: fall back. */
  onLayoutUnavailable?: () => void;
  /**
   * A click opens the details drawer (the `full` variant). Only then does the
   * hover card say "Click for details": an inline card has no drawer to open.
   */
  clickShowsDetails?: boolean;
}

/** Force-directed, or a hierarchy: top-down, left to right, or radial. */
export type GraphLayout = "force" | "tree" | "tree-lr" | "radial" | "workspace";

/** Matches the platform default well enough that the gesture feels native. */
const DOUBLE_CLICK_MS = 350;

/**
 * Upper bound on zoom by hand: close enough to read a dense neighbourhood's
 * labels. Framing has its own, lower bound (`FIT_MAX_ZOOM`).
 */
const MAX_ZOOM = 8;

/**
 * Upper bound on framing. `zoomToFit` has none, so a two- or three-node result
 * framed itself at a scale where the nodes filled the panel like beach balls;
 * capping the FIT keeps a small graph looking small without stopping anyone
 * from zooming in by hand.
 */
const FIT_MAX_ZOOM = 2.2;

/** Line width and arrow length by emphasis, in graph units. */
const EDGE_WIDTH = { strong: 1.8, normal: 1.1, muted: 0.8 } as const;
const EDGE_ARROW = { strong: 7, normal: 5, muted: 4 } as const;

/** What each layout asks of the engine: none is the force layout. */
const DAG_MODE: Record<GraphLayout, "td" | "lr" | "radialout" | undefined> = {
  workspace: undefined,
  force: undefined,
  tree: "td",
  "tree-lr": "lr",
  radial: "radialout",
};

/**
 * How far inside the visible edge a revealed node must sit.
 *
 * Bigger than it looks necessary because captions are drawn BELOW their
 * node: a node exactly on the edge has a legible dot and an unreadable name.
 */
const REVEAL_MARGIN = 48;

/**
 * Breathing room around a fitted graph, in screen pixels.
 *
 * Generous on purpose: `zoomToFit` frames the node CENTRES, so a tight padding
 * clips the captions drawn beneath the outermost nodes — which is exactly
 * where the labels you most want to read tend to sit.
 */
const FIT_PADDING = 64;

/**
 * How long the simulation runs before freezing.
 *
 * force-graph's 15s default leaves a small graph visibly drifting long after
 * it has found its shape, which reads as the page being busy. Large graphs get
 * less, not more: they will never fully converge, and a slideshow of a
 * thousand nodes rearranging is worse than an imperfect but stable picture.
 */
const cooldownFor = (nodeCount: number) => (nodeCount > 600 ? 1400 : 1800);

/**
 * Ticks to run before the first paint when the user has asked for no motion.
 *
 * These are synchronous, so the number is a budget rather than a quality
 * target: enough for the layout to read as a graph, capped so a large result
 * cannot freeze the tab. d3-force is mostly converged well before 300.
 */
const warmupFor = (nodeCount: number) => (nodeCount > 600 ? 120 : 300);

/** How often to re-frame while the layout is still moving. */
const FIT_INTERVAL_MS = 150;
/** Keep re-framing a little past the cooldown so the final shape is included. */
const FIT_TAIL_MS = 600;

/**
 * Force tuning.
 *
 * force-graph's defaults are built for abstract network diagrams: weak
 * repulsion and a short link distance, which packs a labelled graph into a
 * knot where every caption overlaps its neighbours. These spread it out enough
 * that the captions have room, without stringing small graphs across the whole
 * canvas.
 *
 * Both scale with size — a 20-node graph wants more space per node than a
 * 1,000-node one, which would otherwise fly apart.
 */
function tuneForces(
  engine: ForceGraphMethods<EngineNode, EngineLink> | undefined,
  nodeCount: number,
  radiusOf: (node: EngineNode) => number,
): void {
  if (!engine) return;
  const spread = Math.max(0.5, Math.min(1, 60 / Math.max(nodeCount, 1)));
  const charge = engine.d3Force("charge");
  if (charge && typeof (charge as { strength?: unknown }).strength === "function") {
    const base = -120 * spread - 60;
    // Repulsion proportional to size. force-graph registers no collision
    // force, so without this a big hub and its caption sit on top of the
    // small nodes around it — and the hubs are exactly the nodes whose labels
    // you most want to read.
    (charge as unknown as { strength: (fn: (node: EngineNode) => number) => void }).strength(
      (node) => base * (0.7 + radiusOf(node) / 8),
    );
  }
  const link = engine.d3Force("link");
  if (link && typeof (link as { distance?: unknown }).distance === "function") {
    (link as unknown as { distance: (v: number) => void }).distance(
      nodeCount <= 20 ? 88 : 28 * spread + 22,
    );
  }
  engine.d3Force("graphCohesion", cohesionForce());
}

/**
 * A weak pull toward the origin.
 *
 * The link force only acts WITHIN a connected component, and charge pushes
 * everything apart — so a result with two components has nothing holding them
 * together. They drift to opposite corners, `zoomToFit` frames the empty space
 * between them, and a six-node answer renders as two specks with a void in the
 * middle. (Seen on "people who worked on more than one film": two clusters,
 * most of the panel empty.)
 *
 * Written by hand rather than importing `d3-force`: force-graph bundles its
 * own copy, and pulling in a second one to get `forceX` would ship the whole
 * module twice. A d3 force is just a function with an `initialize` hook.
 */
/** Namespaces edge labels in the placement set, which node ids also live in. */
const EDGE_LABEL_PREFIX = "edge:";

/** Set equality by membership — cheaper than rebuilding and re-rendering. */
/**
 * How often the caption placement may be recomputed, in milliseconds.
 *
 * Driven from `onRenderFramePre`, which fires ~60 times a second, so it needs a
 * throttle. Ten passes a second is imperceptible for labels appearing and
 * disappearing, and the placement is skipped entirely when it comes out the
 * same (see `sameIds`), so a settled graph costs a cheap scan and no renders.
 */
const CAPTION_INTERVAL_MS = 100;

/** Set equality by membership — cheaper than rebuilding and re-rendering. */
/**
 * TEMPORARY probe: does `onRenderFramePre` actually fire?
 *
 * `onEngineTick` and `onEngineStop` are in the same typings and never run
 * through the react-kapsule wrapper, so the frame hook cannot be assumed to
 * work either. Logs once and gets deleted along with this comment as soon as
 * the answer is recorded in AGENTS.md.
 */
let framesSeen = 0;
function probeFrameHook(): void {
  framesSeen += 1;
  if (framesSeen === 1 || framesSeen === 60) {
    console.info(`[foundry-graph probe] onRenderFramePre fired ${framesSeen}x`);
  }
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function cohesionForce() {
  let nodes: EngineNode[] = [];
  const force = (alpha: number) => {
    // Proportional to distance, so distant components are pulled hardest and
    // nodes already near the centre are barely touched.
    const k = alpha * 0.09;
    for (const node of nodes) {
      if (node.fx != null || node.fy != null) continue; // pinned: user's choice wins
      if (typeof node.x === "number") node.vx = (node.vx ?? 0) - node.x * k;
      if (typeof node.y === "number") node.vy = (node.vy ?? 0) - node.y * k;
    }
  };
  force.initialize = (initial: EngineNode[]) => {
    nodes = initial;
  };
  return force;
}

/**
 * The force-directed canvas.
 *
 * The ONLY module in this package that imports `react-force-graph-2d`, so the
 * engine can be code-split away from the data model and the surrounding chrome
 * (a guard test enforces the boundary). Everything it needs is passed in
 * already computed — it owns no state of its own beyond the engine handle.
 */
export function GraphCanvas({
  entryId,
  imageLabel,
  preview,
  quickExpand,
  summaries,
  more,
  highlights,
  routeInk,
  activeEdges,
  pathEdges,
  model,
  simulation = model,
  regions,
  styleMap,
  theme,
  state,
  width,
  height,
  onExpandNode,
  insetRight = 0,
  insetTop = 0,
  handleRef,
  reducedMotion = false,
  layout = "force",
  onLayoutUnavailable,
  clickShowsDetails = false,
}: GraphCanvasProps) {
  const engineRef = useRef<ForceGraphMethods<EngineNode, EngineLink> | undefined>(undefined);
  const drawnRef = useRef<ReadonlySet<string>>(new Set());
  const sizeRef = useRef({ width, height });
  sizeRef.current = { width, height };
  const insetRightRef = useRef(insetRight);
  insetRightRef.current = insetRight;
  const insetTopRef = useRef(insetTop);
  insetTopRef.current = insetTop;
  const available = width - insetRight;
  // Keep the action menu readable beside the drawer. Below this width the
  // ordinary tooltip still identifies a node without covering the drawer.
  const interactivePreview = available >= 256 ? preview : undefined;
  const autoFitCancelledRef = useRef(false);
  const fittedZoomRef = useRef(Infinity);

  /**
   * Frame the graph into what the user can SEE, not into the whole canvas.
   *
   * `zoomToFit` knows nothing about the details drawer, so a fit ran while one
   * is open settles half the graph underneath it — and because a merge changes
   * the model, the fit loop it restarts would undo the `reveal` that had just
   * brought the selected node clear. Centre the graph between the path
   * controls and the details drawer.
   */
  const regionRef = useRef(regions);
  regionRef.current = regions;
  const fit = useCallback(
    (durationMs = 0, ids?: ReadonlySet<string>, top = insetTopRef.current) => {
      const engine = engineRef.current;
      if (!engine) return;
      const right = insetRightRef.current;
      // Framed here rather than by `zoomToFit`, which has no upper bound: the
      // fit is capped (`FIT_MAX_ZOOM`) while the zoom by hand is not.
      const boxes = regionRef.current?.filter((b) => b.ids.some((id) => drawnRef.current.has(id)));
      const box =
        boxes?.length && !ids
          ? {
              x: [Math.min(...boxes.map((b) => b.x)), Math.max(...boxes.map((b) => b.x + b.width))],
              y: [
                Math.min(...boxes.map((b) => b.y)),
                Math.max(...boxes.map((b) => b.y + b.height)),
              ],
            }
          : engine.getGraphBbox(
              (node) => (!ids || ids.has(node.id)) && drawnRef.current.has(node.id),
            );
      const { width: w, height: h } = sizeRef.current;
      if (!box || w <= 0 || h <= 0) return;
      const availableWidth = Math.max(1, w - right);
      const availableHeight = Math.max(1, h - top);
      const pad = Math.min(FIT_PADDING, availableWidth / 5, availableHeight / 5);
      const zoom = Math.min(
        FIT_MAX_ZOOM,
        // No floor but a positive one: a wide hierarchy can need far less
        // than 0.05 to fit, and a floor would leave its ends off-screen.
        Math.max(1e-4, (availableWidth - pad * 2) / Math.max(1, box.x[1] - box.x[0])),
        Math.max(1e-4, (availableHeight - pad * 2) / Math.max(1, box.y[1] - box.y[0])),
      );
      fittedZoomRef.current = zoom;
      engine.centerAt(
        (box.x[0] + box.x[1]) / 2 + right / 2 / zoom,
        (box.y[0] + box.y[1]) / 2 - top / 2 / zoom,
        durationMs,
      );
      engine.zoom(zoom, durationMs);
    },
    [],
  );

  /**
   * Restart the layout.
   *
   * `d3ReheatSimulation` only sets `alpha` back to 1 and un-pauses the engine
   * — the ticks themselves happen in the render loop, one per frame, and under
   * reduced motion `cooldownTicks`/`cooldownTime` are 0, so the engine stops
   * again on the very next frame having ticked nothing. Reheat was a button
   * that did nothing at all for exactly the users who cannot see a layout
   * settle and most need it re-run.
   *
   * The warmup ticks are the settle those users get, and they run
   * SYNCHRONOUSLY whenever force-graph re-runs its update — which a new
   * `graphData` identity is what causes. So: reset alpha, then re-identify the
   * data. Same restart, arrived at without motion.
   */
  const [layoutEpoch, setLayoutEpoch] = useState(0);
  const reheat = useCallback(() => {
    engineRef.current?.d3ReheatSimulation();
    if (reducedMotion) setLayoutEpoch((epoch) => epoch + 1);
  }, [reducedMotion]);

  /**
   * Memoised, and that is load-bearing twice over.
   *
   * An inline `{ nodes, links }` is a new object on every render, and
   * react-kapsule forwards a prop whose identity changed — so a hover, a
   * search keystroke or a selection re-ran force-graph's whole update: the
   * warmup ticks again (all of them, synchronously, under reduced motion) and
   * `resetCountdown`, which restarts the cooldown clock. A graph the user was
   * hovering therefore never reached its settle. Handing the same object back
   * until the model or the layout epoch actually changes is what makes the
   * update mean "the graph changed".
   */
  const graphData = useMemo(
    () => ({ nodes: simulation.nodes, links: simulation.links }),
    [simulation.nodes, simulation.links, layoutEpoch],
  );
  const hierarchy = useMemo(() => {
    if (layout !== "tree" && layout !== "tree-lr") return;
    return entryHierarchy(simulation, entryId, layout === "tree" ? "y" : "x");
  }, [simulation, entryId, layout]);

  useImperativeHandle(
    handleRef,
    () => ({
      zoomToFit: (durationMs = 400) => fit(reducedMotion ? 0 : durationMs),
      fitPath: (ids) => {
        autoFitCancelledRef.current = true;
        fit(reducedMotion ? 0 : 400, ids);
      },
      centerOn: (nodeId, durationMs = 400) => {
        const node = model.nodes.find((candidate) => candidate.id === nodeId);
        if (!node || typeof node.x !== "number" || typeof node.y !== "number") return;
        // Offset by half the covered strip, so the node lands in the middle of
        // what is visible rather than the middle of the canvas. Centring a node
        // underneath the panel that describes it is the failure this exists to
        // prevent — and it is the agent's own `graph_select_node` that would
        // most often cause it.
        const zoom = engineRef.current?.zoom() || 1;
        engineRef.current?.centerAt(
          node.x + insetRight / 2 / zoom,
          node.y - insetTop / 2 / zoom,
          reducedMotion ? 0 : durationMs,
        );
      },
      reveal: (nodeId, durationMs = 400) => {
        const engine = engineRef.current;
        const node = model.nodes.find((candidate) => candidate.id === nodeId);
        if (!engine || !node || typeof node.x !== "number" || typeof node.y !== "number") return;
        const screen = engine.graph2ScreenCoords(node.x, node.y);
        const right = width - insetRight - REVEAL_MARGIN;
        const marginY = Math.min(REVEAL_MARGIN, (height - insetTop) / 2);
        const top = insetTop + marginY;
        const bottom = height - marginY;
        // Signed distance out of the comfortable box, zero when inside it.
        const dx = Math.max(0, screen.x - right) + Math.min(0, screen.x - REVEAL_MARGIN);
        const dy = Math.max(0, screen.y - bottom) + Math.min(0, screen.y - top);
        if (dx === 0 && dy === 0) return;
        const zoom = engine.zoom() || 1;
        const centre = engine.centerAt();
        engine.centerAt(centre.x + dx / zoom, centre.y + dy / zoom, reducedMotion ? 0 : durationMs);
      },
      reheat,
      cancelAutoFit: () => {
        autoFitCancelledRef.current = true;
      },
    }),
    [model.nodes, reducedMotion, insetRight, insetTop, width, height, reheat],
  );

  const {
    selection,
    hoveredId,
    matchedIds,
    hiddenLabels,
    pinnedIds,
    query,
    selectNode,
    selectEdge,
    setHoveredId,
    togglePinned,
  } = state;

  // Perspectives affect visibility only. Replacing graphData reruns warmup
  // and moves the anchor, even when the user has just panned to it.
  const drawn = useMemo(
    () => new Set(model.nodes.filter((n) => !hiddenLabels.has(primaryLabel(n))).map((n) => n.id)),
    [model.nodes, hiddenLabels],
  );
  drawnRef.current = drawn;
  // A filter during the initial settle must not restart camera framing.
  useEffect(() => {
    autoFitCancelledRef.current = true;
  }, [drawn]);
  const drawnLinks = useMemo(() => new Set(model.links.map((e) => e.id)), [model.links]);
  const isHidden = useCallback((node: GraphNode) => !drawn.has(node.id), [drawn]);

  const isLinkHidden = useCallback(
    (link: EngineLink) => {
      if (!drawnLinks.has(link.id)) return true;
      const source = link.source as EngineNode | string | undefined;
      const target = link.target as EngineNode | string | undefined;
      // force-graph replaces the endpoint ids with the node objects once the
      // graph is loaded, and hands back the raw id before that.
      return (
        (typeof source === "object" && source !== null && isHidden(source)) ||
        (typeof target === "object" && target !== null && isHidden(target))
      );
    },
    [isHidden, drawnLinks],
  );

  /**
   * Select on click, expand on double-click.
   *
   * `react-force-graph-2d` exposes no double-click event — only click, right-click
   * and hover — so the gesture is reconstructed here. Bloom expands on
   * double-click and that is the muscle memory people bring, so "no library
   * support" is not a good enough reason to move it onto a different gesture.
   *
   * The first click still selects, which is what makes this feel right: the
   * inspector opens immediately and the expand lands on top of it.
   */
  const lastClickRef = useRef<{ id: string; at: number } | null>(null);
  const handleNodeClick = useCallback(
    (node: EngineNode) => {
      const id = String(node.id);
      const now = Date.now();
      const previous = lastClickRef.current;
      lastClickRef.current = { id, at: now };
      selectNode(node);
      if (onExpandNode && previous && previous.id === id && now - previous.at <= DOUBLE_CLICK_MS) {
        lastClickRef.current = null;
        onExpandNode(node);
      }
    },
    [onExpandNode, selectNode],
  );

  /**
   * Captions that can be drawn without overprinting each other.
   *
   * Recomputed from SCREEN positions, so it has to run after the engine has
   * placed the nodes and again whenever the view moves. `onRenderFramePre`
   * would be the natural home — reset per frame, no staleness — but callbacks
   * on this wrapper are not to be trusted (`onEngineTick` and `onEngineStop`
   * never fire), so this is driven from React and the frame hook is only used
   * as a signal that the view changed.
   */
  const workspaces = useMemo(() => {
    const home = model.nodes.find((n) => n.id === entryId)?.workspaceName;
    return new Map(
      model.nodes.flatMap((n) =>
        n.workspaceName && n.workspaceName !== home
          ? [[n.id, truncateCaption(n.workspaceName)] as const]
          : [],
      ),
    );
  }, [model.nodes, entryId]);
  const measure = useMemo(() => createCaptionMeasurer(), []);
  // Workspace and ordinary relationship labels use the smaller canvas font.
  const measureSecondary = useMemo(
    () => createCaptionMeasurer("10px ui-sans-serif, system-ui, sans-serif"),
    [],
  );
  const [captioned, setCaptioned] = useState<Set<string>>(() => new Set());
  const repeatedLabel = useMemo(
    () =>
      model.links.length >= 5 &&
      model.links.every((link) => !link.caption && link.type === model.links[0]?.type),
    [model.links],
  );
  const captionInputsRef = useRef({ selectedId: "", hoveredId: "", matchedIds: new Set<string>() });

  const recomputeCaptions = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || width === 0 || height === 0) return;
    const zoom = engine.zoom() || 1;
    const { selectedId, hoveredId: hovered, matchedIds: matches } = captionInputsRef.current;

    const screens = new Map<string, { x: number; y: number; radius: number }>();
    const obstacles: { id: string; rect: ReturnType<typeof nodeRect> }[] = [];
    const candidates: LabelCandidate[] = [];

    for (const node of model.nodes) {
      if (typeof node.x !== "number" || typeof node.y !== "number") continue;
      if (isHidden(node)) continue;
      const style = styleMap.styleForNode(node);
      const screen = engine.graph2ScreenCoords(node.x, node.y);
      const id = String(node.id);
      const radius = style.radius * zoom;
      screens.set(id, { x: screen.x, y: screen.y, radius });
      obstacles.push({ id, rect: nodeRect(screen.x, screen.y, radius) });
      if (!style.caption) continue;
      candidates.push({
        id,
        rect: captionRect(
          screen.x,
          screen.y,
          radius,
          Math.max(
            measure(truncateCaption(style.caption)),
            measureSecondary(workspaces.get(id) ?? ""),
          ),
          {
            lineHeight: workspaces.has(id) ? 28 : 14,
            gap: id === selectedId || id === entryId || highlights.has(id) ? 8 : 3,
          },
        ),
        tier:
          id === entryId || id === selectedId || id === hovered
            ? LabelTier.Pinned
            : matches.has(id) || highlights.has(id)
              ? LabelTier.Match
              : LabelTier.Caption,
        weight: style.radius,
        exempt: [id],
      });
    }

    // Relationship types compete in the same pass, one tier down. They overlap
    // captions as readily as captions overlap each other, and a `DIRECTED` you
    // cannot read is a smaller loss than a `Metropolis` you cannot read.
    for (const link of model.links) {
      // What is painted is what is measured: the caption when there is one.
      const text = relationshipName(link as EngineLink);
      if (!text) continue;
      const source = screens.get(String((link.source as EngineNode)?.id ?? link.source));
      const target = screens.get(String((link.target as EngineNode)?.id ?? link.target));
      if (!source || !target) continue;
      const sourceId = String((link.source as EngineNode)?.id ?? link.source);
      const targetId = String((link.target as EngineNode)?.id ?? link.target);
      if (repeatedLabel && sourceId !== hovered && targetId !== hovered) continue;
      candidates.push({
        once: regionRef.current && sourceId !== hovered && targetId !== hovered ? text : undefined,
        id: `${EDGE_LABEL_PREFIX}${(link as EngineLink).id}`,
        rect: edgeLabelRect(
          source.x,
          source.y,
          target.x,
          target.y,
          (link.emphasis === "strong" ? measure : measureSecondary)(text),
        ),
        tier: LabelTier.Edge,
        weight: 0,
        exempt: [sourceId, targetId],
      });
    }

    const next = placeLabels(candidates, { obstacles, viewport: { width, height } });
    // Replace only on a real change: this runs on every frame the view moves,
    // and a new Set each time would re-render the whole canvas for nothing.
    setCaptioned((prev) => (sameIds(prev, next) ? prev : next));
  }, [
    model.nodes,
    model.links,
    repeatedLabel,
    styleMap,
    isHidden,
    measure,
    measureSecondary,
    workspaces,
    entryId,
    highlights,
    width,
    height,
  ]);

  const quickEnabled = !!(preview && quickExpand && available > 180);
  const badges = useMemo(
    () => (quickEnabled ? model.nodes.filter((n) => drawn.has(n.id) && more?.has(n.id)) : []),
    [quickEnabled, model.nodes, drawn, more],
  );
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const positionBadges = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || !badges.length) return;
    const k = engine.zoom() || 1;
    // Keep an overview readable when most nodes can expand. The node someone
    // is exploring keeps its action even before there is room for the rest.
    const atOverview = drawn.size > 32 && k < fittedZoomRef.current * 1.28;
    for (const node of badges) {
      const el = buttons.current.get(node.id);
      if (!el || node.x == null || node.y == null) continue;
      const p = engine.graph2ScreenCoords(node.x, node.y);
      const r = styleMap.styleForNode(node).radius * k;
      const compact = r < 7;
      const size = compact ? 12 : 20;
      const offset = (r + size / 4) * 0.707;
      const x = Math.round(p.x + offset - size / 2);
      const y = Math.round(p.y - offset - size / 2);
      const active =
        node.id === hoveredId ||
        node.id === selection.node?.id ||
        el === overBadge.current ||
        el === document.activeElement;
      const hidden =
        (!active && atOverview) ||
        r < (active ? 2 : 7) ||
        x < 0 ||
        x + size > width - insetRight ||
        y < insetTop ||
        y + size > height;
      if (el.hidden !== hidden) el.hidden = hidden;
      if (!hidden && el.hasAttribute("data-compact") !== compact)
        el.toggleAttribute("data-compact", compact);
      const t = "translate(" + x + "px, " + y + "px)";
      if (!hidden && el.style.transform !== t) el.style.transform = t;
    }
  }, [
    badges,
    width,
    height,
    insetRight,
    insetTop,
    styleMap,
    hoveredId,
    selection.node?.id,
    drawn.size,
  ]);
  useEffect(positionBadges, [positionBadges]);
  const lastPlacedRef = useRef(0);
  const handleFramePre = useCallback(
    (ctx: CanvasRenderingContext2D, zoom: number) => {
      positionBadges();
      if (regions) paintRegions(ctx, zoom, regions, drawn, theme);
      const now = Date.now();
      if (now - lastPlacedRef.current < CAPTION_INTERVAL_MS) return;
      lastPlacedRef.current = now;
      recomputeCaptions();
    },
    [positionBadges, recomputeCaptions, regions, drawn, theme],
  );

  /**
   * Keep the whole graph in frame while the layout settles.
   *
   * Driven from React on an interval rather than from force-graph's
   * `onEngineTick` / `onEngineStop`: those callbacks do not fire through the
   * react-kapsule wrapper (verified in a browser — the imperative
   * `zoomToFit` works, the callbacks never run), so anything hung off them
   * silently never happens.
   *
   * Without this the first seconds show whatever fraction of the graph the
   * random initial layout put on screen, usually wildly zoomed in. Re-framing
   * as it forms means the layout is legible the whole time.
   *
   * It stops once the simulation has settled: a view that re-frames itself
   * after the user has panned somewhere is worse than one that never fits.
   * Re-runs on resize, because the panel is drag-resizable and has a
   * fullscreen toggle.
   */
  // `styleMap` is rebuilt whenever the THEME changes, because it carries the
  // resolved canvas colours — and the fit loop below must not restart for a
  // colour. A user who switched to dark mode after arranging the graph lost
  // their view and could not get it back for the ~6.6s the loop runs. Read
  // through a ref so only the layout inputs are dependencies.
  const radiusRef = useRef((node: EngineNode) => styleMap.styleForNode(node).radius);
  radiusRef.current = (node: EngineNode) => styleMap.styleForNode(node).radius;

  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    // Install after the other forces so their velocity contributes only
    // across each level. Align immediately before the first frame.
    tuneForces(engine, simulation.nodes.length, (node) => radiusRef.current(node));
    const previousHierarchy = engine.d3Force("entryHierarchy");
    engine.d3Force("entryHierarchy", hierarchy ?? null);
    hierarchy?.();
    // Force and an anchored hierarchy both leave the engine's dagMode unset.
    // Removing the custom force alone does not wake a settled simulation.
    if (hierarchy || previousHierarchy) reheat();
  }, [hierarchy, simulation.nodes.length, reheat]);

  useEffect(() => {
    if (width === 0 || height === 0) return;
    // Each genuine graph/viewport change gets one settling pass. Pointer or
    // wheel input cancels it through the handle: once the user takes control,
    // an automatic zoom-to-fit must never overwrite their camera.
    autoFitCancelledRef.current = false;

    const deadline = Date.now() + cooldownFor(simulation.nodes.length) + FIT_TAIL_MS;
    // Keep an ongoing settle independent of path controls opening or wrapping.
    const top = insetTopRef.current;
    // Fit immediately so nothing is off-screen even for one frame.
    fit(0, undefined, top);
    const timer = setInterval(() => {
      if (autoFitCancelledRef.current || Date.now() > deadline) {
        clearInterval(timer);
        return;
      }
      // Glide, over exactly one interval: an instant re-frame every 150ms
      // while the nodes still move read as the camera jittering.
      fit(reducedMotion ? 0 : FIT_INTERVAL_MS, undefined, top);
    }, FIT_INTERVAL_MS);
    return () => clearInterval(timer);
    // `fit` reads the drawer's width through a ref rather than taking it as a
    // dependency: opening the drawer must not restart the fit loop, or the
    // click that means "tell me about this node" would re-frame the graph the
    // user had arranged. `reveal` is what handles the drawer opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulation, width, height, fit, layout, reducedMotion]);

  // Selection, hover and search decide a caption's priority, so a change to
  // any of them re-places. Held in a ref as well so the framing interval and
  // the zoom handler can read them without being rebuilt on every hover.
  useEffect(() => {
    captionInputsRef.current = {
      selectedId: selection.node ? String(selection.node.id) : "",
      hoveredId: hoveredId ?? "",
      matchedIds,
    };
    recomputeCaptions();
  }, [selection.node, hoveredId, matchedIds, recomputeCaptions]);

  // A search is active when it can MATCH something, which is the trimmed term.
  // `matchNodes` trims and returns nothing for whitespace, so testing the raw
  // length instead dimmed every node as a non-match: typing a space into the
  // toolbar, or `graph_search(" ")`, greyed the entire graph out.
  const searching = query.trim().length > 0;

  const nodeCanvasObject = useCallback(
    (node: PositionedNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const graphNode = node as EngineNode;
      const isSelected = selection.node?.id === graphNode.id;
      const isHovered = hoveredId === graphNode.id;
      const isMatch = searching && matchedIds.has(graphNode.id);
      paintNode(
        node,
        {
          style: styleMap.styleForNode(graphNode),
          workspace: regions ? undefined : workspaces.get(graphNode.id),
          more: !quickEnabled && more?.has(graphNode.id),
          entry: graphNode.id === entryId,
          highlighted: highlights.has(graphNode.id),
          selected: isSelected,
          hovered: isHovered,
          dimmed:
            !isSelected &&
            !isHovered &&
            graphNode.id !== entryId &&
            !(pathEdges && highlights.has(graphNode.id)) &&
            (searching ? !isMatch : highlights.size > 0 && !highlights.has(graphNode.id)),
          pinned: pinnedIds.has(graphNode.id),
          // Placement decides, and it already knows about selection, hover
          // and search — see `recomputeCaptions`. Re-adding "always show the
          // selected node" here would put back the overlaps.
          showCaption: captioned.has(graphNode.id),
        },
        theme,
        ctx,
        globalScale,
      );
    },
    [
      entryId,
      workspaces,
      regions,
      quickEnabled,
      more,
      highlights,
      pathEdges,
      styleMap,
      selection.node?.id,
      hoveredId,
      searching,
      matchedIds,
      pinnedIds,
      theme,
      captioned,
    ],
  );

  const nodePointerAreaPaint = useCallback(
    (node: PositionedNode, color: string, ctx: CanvasRenderingContext2D) => {
      paintNodePointerArea(node, color, styleMap.styleForNode(node as EngineNode), ctx);
    },
    [styleMap],
  );

  const mutedEdges = useMemo(() => {
    const ids = new Set<string>();
    if (!pathEdges && (highlights.size || searching)) {
      const active = searching ? matchedIds : highlights;
      for (const link of model.links) {
        const touches = (id?: string) =>
          id !== undefined && (active.has(id) || id === hoveredId || id === selection.node?.id);
        if (!touches(endpointId(link.source)) && !touches(endpointId(link.target)))
          ids.add(link.id);
      }
    }
    return ids;
  }, [model.links, pathEdges, highlights, searching, matchedIds, hoveredId, selection.node]);
  const linkColor = (link: Pick<EngineLink, "id" | "emphasis">) => {
    if (mutedEdges.has(link.id)) return theme.border;
    if (routeInk?.has(link.id)) return routeInk.get(link.id)!;
    if (pathEdges) return pathEdges.has(link.id) ? theme.ring : theme.border;
    return link.emphasis === "strong" ? theme.ring : theme.mutedForeground;
  };

  const linkCanvasObject = useCallback(
    (link: PositionedLink, ctx: CanvasRenderingContext2D, globalScale: number) => {
      // Only worth drawing while the graph is sparse enough to read.
      if (mutedEdges.has((link as EngineLink).id)) return;
      if (pathEdges && !pathEdges.has((link as EngineLink).id)) return;
      if (model.links.length > 300 && !pathEdges) return;
      if (!captioned.has(`${EDGE_LABEL_PREFIX}${(link as EngineLink).id}`)) return;
      paintEdgeLabel(
        link,
        relationshipName(link as EngineLink),
        theme,
        ctx,
        globalScale,
        (link as EngineLink).emphasis,
      );
    },
    [model.links.length, theme, captioned, pathEdges, mutedEdges],
  );

  /**
   * Freezing is a fact about the ENGINE, not about a React Set.
   *
   * The Freeze button and the right-click action only ever added an id to
   * `pinnedIds`; the simulation never heard about it, so a node the UI marked
   * frozen carried on drifting. The inverse was broken too: `onNodeDragEnd`
   * writes `fx`/`fy` directly, so "Unpin all" cleared the set and left every
   * dragged node nailed in place with no marker to say why.
   *
   * One reconciliation, both directions. Mutating the node objects is the
   * interface force-graph offers — they are the same objects the simulation
   * holds — so the reheat is what makes the change visible.
   */
  useEffect(() => {
    if (regions) return;
    let changed = false;
    for (const node of simulation.nodes) {
      const shouldPin = pinnedIds.has(node.id);
      const isPinned = node.fx != null || node.fy != null;
      if (shouldPin === isPinned) continue;
      if (shouldPin) {
        node.fx = node.x;
        node.fy = node.y;
      } else {
        node.fx = undefined;
        node.fy = undefined;
      }
      changed = true;
    }
    if (changed) reheat();
  }, [pinnedIds, simulation.nodes, reheat, regions]);

  const [anchor, setAnchor] = useState<{ gap: number; id: string; x: number; y: number }>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  const overBadge = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(() => {
    clearTimeout(timer.current);
    held.current = false;
    setAnchor(undefined);
  }, []);
  useEffect(() => {
    close();
    return () => clearTimeout(timer.current);
  }, [model.nodes, hiddenLabels, width, height, insetRight, insetTop, close, !!interactivePreview]);
  function leave() {
    held.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(close, 350);
  }
  function hover(node: EngineNode | null) {
    setHoveredId(node ? String(node.id) : null);
    if (!interactivePreview || held.current || quick || overBadge.current?.matches(":hover"))
      return;
    if (!node) {
      leave();
      return;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const engine = engineRef.current;
      if (!engine || node.x == null || node.y == null) return;
      const { x, y } = engine.graph2ScreenCoords(node.x, node.y);
      const gap = styleMap.styleForNode(node).radius * (engine.zoom() || 1) + 5;
      setAnchor({ id: node.id, x, y, gap });
    }, 180);
  }
  const [quick, setQuick] = useState<{ id: string; x: number; y: number }>();
  const popup = useRef<HTMLDivElement>(null);
  function openQuick(node: EngineNode) {
    const engine = engineRef.current;
    if (!engine || node.x == null || node.y == null) return;
    close();
    setQuick({ id: node.id, ...engine.graph2ScreenCoords(node.x, node.y) });
  }
  useEffect(() => {
    // Merging background routes rebuilds the model. Keep a live preview
    // anchored to its id while the same node is still drawn.
    if (quick && (!quickEnabled || !drawn.has(quick.id))) setQuick(undefined);
  }, [quick, drawn, quickEnabled]);
  useEffect(() => {
    if (!quick) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setQuick(undefined);
    };
    const outside = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !popup.current?.contains(e.target) &&
        !e.target.closest("[data-radix-popper-content-wrapper]")
      )
        setQuick(undefined);
    };
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", outside, true);
    popup.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [quick]);
  const current = quick && model.nodes.find((n) => n.id === quick.id);
  const w = Math.min(360, available - 16);
  const shown = anchor && model.nodes.find((n) => n.id === anchor.id);
  return (
    <>
      <div role="img" aria-label={imageLabel} onWheelCapture={close} onPointerDownCapture={close}>
        <ForceGraph2D<EngineNode, EngineLink>
          ref={engineRef}
          graphData={graphData}
          enableNodeDrag={!regions}
          width={width}
          height={height}
          backgroundColor="transparent"
          // The bound on zooming by hand; framing has its own, lower one (`fit`).
          maxZoom={MAX_ZOOM}
          dagMode={hierarchy ? undefined : DAG_MODE[layout]}
          dagLevelDistance={HIERARCHY_LEVEL_DISTANCE}
          // A cycle in an unanchored DAG falls back to force layout.
          onDagError={() => onLayoutUnavailable?.()}
          nodeRelSize={4}
          nodeVal={(node) => (styleMap.styleForNode(node as EngineNode).radius / 4) ** 2}
          nodeVisibility={(node) => !isHidden(node)}
          // Hiding a label has to hide its relationships too. `nodeVisibility`
          // alone leaves the links drawn, so filtering a type out of the legend
          // left arrows pointing at nothing — which reads as missing nodes rather
          // than as a filter doing its job.
          linkVisibility={(link) => !isLinkHidden(link)}
          // MUST return an element, never a string: force-graph's tooltip assigns
          // a string via innerHTML, which would execute markup stored in the graph.
          nodeLabel={
            ((node: EngineNode) =>
              interactivePreview
                ? null
                : nodeTooltip(node, styleMap, { clickShowsDetails })) as never
          }
          linkLabel={
            ((link: EngineLink) =>
              edgeTooltip(link as unknown as GraphEdge, { clickShowsDetails })) as never
          }
          nodeCanvasObject={nodeCanvasObject}
          nodePointerAreaPaint={nodePointerAreaPaint}
          linkCanvasObjectMode={() => "after"}
          linkCanvasObject={linkCanvasObject}
          // What the graph is ABOUT reads first: a `strong` edge is drawn in the
          // accent, thicker and with a larger arrow; structure (`muted`) recedes.
          // border is too faint to follow across a canvas; mutedForeground reads
          // as a line without competing with the nodes.
          linkColor={linkColor}
          linkLineDash={(link) => (isStructure(link as unknown as GraphEdge) ? [4, 4] : null)}
          linkWidth={(link) =>
            pathEdges
              ? pathEdges.has(link.id)
                ? activeEdges?.has(link.id)
                  ? 4
                  : 2.5
                : 0.6
              : EDGE_WIDTH[link.emphasis ?? "normal"]
          }
          linkDirectionalArrowLength={(link) =>
            mutedEdges.has(link.id)
              ? 0
              : pathEdges
                ? pathEdges.has(link.id)
                  ? 6
                  : 0
                : EDGE_ARROW[link.emphasis ?? "normal"]
          }
          // Clear the outer ring. The engine positions the tip relative to
          // the free segment between the two discs, minus the arrow length.
          linkDirectionalArrowRelPos={({ source, target, emphasis }) => {
            if (
              typeof source !== "object" ||
              typeof target !== "object" ||
              source.x == null ||
              source.y == null ||
              target.x == null ||
              target.y == null
            )
              return 1;
            const decorated = target.id === entryId || highlights.has(target.id);
            if (!decorated && target.id !== selection.node?.id && target.id !== hoveredId) return 1;
            const room =
              Math.hypot(source.x - target.x, source.y - target.y) -
              radiusRef.current(source) -
              radiusRef.current(target) -
              (pathEdges ? 6 : EDGE_ARROW[emphasis ?? "normal"]);
            if (room <= 0) return 1;
            const zoom = engineRef.current?.zoom() || 1;
            const gap = Math.max(decorated ? 9 / zoom : 0, 3 + 2 / zoom);
            return 1 - Math.min(0.35, gap / room);
          }}
          linkDirectionalArrowColor={linkColor}
          d3VelocityDecay={0.32}
          // Every way a label can move — the layout settling, a pan, a zoom, or the
          // user dragging one node — shows up as a rendered frame, and nothing else
          // reports all four. `onRenderFramePre` DOES fire through this wrapper,
          // unlike `onEngineTick`/`onEngineStop`; verified in a browser.
          onRenderFramePre={handleFramePre}
          onNodeClick={(node) => {
            close();
            handleNodeClick(node);
          }}
          onNodeDrag={close}
          onNodeRightClick={(node) => togglePinned(String(node.id))}
          onLinkClick={(link) => selectEdge(link as unknown as GraphEdge)}
          onNodeHover={hover}
          onBackgroundClick={() => {
            close();
            state.clearSelection();
          }}
          onNodeDragEnd={(node) => {
            // Dragging pins: the position the user chose is the point of dragging.
            node.fx = node.x;
            node.fy = node.y;
            if (!pinnedIds.has(String(node.id))) togglePinned(String(node.id));
          }}
          // Reduced motion means "do not ANIMATE the settle", not "do not settle".
          // `cooldownTime: 0` alone stopped the simulation before it had arranged
          // anything, so these users got the engine's initial placement — a
          // scatter with edges crossing at random, which is not a graph. The ticks
          // run synchronously before the first paint instead: the same layout,
          // arrived at without motion. Bounded, because they block. Everyone gets
          // them: a graph that first appears as a random scatter and then sorts
          // itself out in view read as jitter; it now opens nearly settled.
          warmupTicks={regions ? 0 : warmupFor(simulation.nodes.length)}
          cooldownTicks={reducedMotion || regions ? 0 : 90}
          cooldownTime={reducedMotion ? 0 : cooldownFor(simulation.nodes.length)}
        />
      </div>
      {badges.map((n) => {
        const title = "Quick expand " + styleMap.styleForNode(n).caption;
        return (
          <button
            key={n.id}
            ref={(el) => {
              if (el) buttons.current.set(n.id, el);
              else buttons.current.delete(n.id);
            }}
            type="button"
            hidden
            title={summaries?.get(n.id) ?? title}
            aria-description={summaries?.get(n.id)}
            aria-label={title}
            onPointerEnter={(event) => {
              overBadge.current = event.currentTarget;
              close();
            }}
            onPointerLeave={() => {
              overBadge.current = null;
            }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              close();
            }}
            onClick={() => {
              overBadge.current = null;
              openQuick(n);
            }}
            className="absolute left-0 top-0 grid size-5 place-items-center rounded-full border-2 border-background bg-primary text-sm font-bold leading-none text-primary-foreground shadow-sm hover:ring-2 hover:ring-primary data-[compact]:size-3 data-[compact]:border data-[compact]:text-[9px]"
          >
            +
          </button>
        );
      })}
      {quickEnabled && quick && current && quickExpand && (
        <div
          ref={popup}
          tabIndex={-1}
          role="dialog"
          aria-label="Quick expand"
          className="absolute z-20 overflow-auto rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg outline-none"
          style={{
            width: w,
            maxHeight: Math.max(0, height - insetTop - 16),
            left: Math.max(
              8,
              Math.min(
                available - w - 8,
                quick.x + w + 36 < available ? quick.x + 28 : quick.x - w - 28,
              ),
            ),
            top: Math.max(insetTop + 8, Math.min(height - 430, quick.y - 60)),
          }}
        >
          <div className="truncate text-xs text-muted-foreground">
            {[styleMap.nameForLabel(primaryLabel(current)), current.workspaceName]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="mb-3 line-clamp-2 text-sm font-semibold">
            {styleMap.styleForNode(current).caption}
          </div>
          {quickExpand(current, () => setQuick(undefined), true)}
        </div>
      )}
      {!quick && interactivePreview && anchor && shown && (
        <NodePreview
          onExpand={quickEnabled ? () => openQuick(shown) : undefined}
          node={shown}
          options={interactivePreview}
          gap={anchor.gap}
          x={anchor.x}
          y={anchor.y}
          width={available}
          height={height}
          insetTop={insetTop}
          caption={styleMap.styleForNode(shown).caption}
          kind={styleMap.nameForLabel(primaryLabel(shown))}
          summary={summaries?.get(shown.id)}
          more={!!more?.has(shown.id)}
          close={close}
          hold={() => {
            held.current = true;
            clearTimeout(timer.current);
          }}
          leave={leave}
        />
      )}
    </>
  );
}

export default GraphCanvas;
