import type { RoutePath } from "./graph-path.ts";
import type { GraphTheme } from "./theme.ts";

export function routeOverlay(paths: RoutePath[], theme: GraphTheme, order: RoutePath[] = paths) {
  const colors = [0, 3, 2].map((i) => theme.palette[i] ?? theme.ring);
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const ink = new Map<string, string>();
  paths.forEach((path) => {
    const i = order.indexOf(path);
    path.nodes.forEach((id) => nodes.add(id));
    for (const id of path.edges) {
      ink.set(id, edges.has(id) ? theme.foreground : (colors[i] ?? theme.ring));
      edges.add(id);
    }
  });
  return { colors, nodes, edges, ink };
}
