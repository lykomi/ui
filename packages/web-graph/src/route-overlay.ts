import type { RoutePath } from "./graph-path.ts";
import { FALLBACK_THEME, type GraphTheme } from "./theme.ts";

export function routeOverlay(paths: RoutePath[], theme: GraphTheme, order: RoutePath[] = paths) {
  // A scoped host may define only one or two palette entries.
  const colors = [
    ...new Set(
      [
        theme.palette[0],
        theme.palette[3] ?? FALLBACK_THEME.palette[3],
        theme.palette[2] ?? FALLBACK_THEME.palette[5],
        ...theme.palette,
        ...FALLBACK_THEME.palette,
      ].filter((c): c is string => !!c && c !== theme.foreground),
    ),
  ].slice(0, 3);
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
