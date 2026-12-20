import { endpointId, type GraphModel, type EngineNode } from "./use-graph-model.ts";
import type { GraphTheme } from "./theme.ts";

interface Region {
  name: string;
  ids: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

// Layout copies own the fixed coordinates. Switching back restores the original
// simulation, including any pins the reader set before grouping.
export function groupWorkspaces(model: GraphModel) {
  const groups = new Map<string, EngineNode[]>();
  for (const node of model.nodes) {
    const key = node.workspaceName?.trim() || "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(node);
  }
  const regions: Region[] = [];
  const nodes: EngineNode[] = [];
  const columns = Math.max(1, Math.ceil(Math.sqrt(groups.size * 1.5)));
  const degree = new Map<string, number>();
  for (const edge of model.links)
    for (const end of [edge.source, edge.target]) {
      const id = endpointId(end);
      if (id) degree.set(id, (degree.get(id) ?? 0) + 1);
    }
  const score = (items: EngineNode[]) =>
    items.reduce((sum, n) => sum + (degree.get(n.id) ?? 0), 0) / items.length;
  let x = 0,
    y = 0,
    bottom = 0;
  for (const [name, items] of [...groups].sort(
    (a, b) => score(b[1]) - score(a[1]) || a[1].length - b[1].length || a[0].localeCompare(b[0]),
  )) {
    const across = Math.ceil(Math.sqrt(items.length * 0.7));
    const width = Math.max(230, across * 176 + 20),
      height = Math.ceil(items.length / across) * 108 + 76;
    if (regions.length && regions.length % columns === 0) {
      x = 0;
      y = bottom + 40;
    }
    regions.push({ name, ids: items.map((n) => n.id), x, y, width, height });
    items.forEach((node, i) => {
      const fx = x + width / 2 + ((i % across) - (across - 1) / 2) * 176,
        fy = y + 82 + Math.floor(i / across) * 108 + ((i % across) * 34) / across;
      nodes.push({ ...node, x: fx, y: fy, fx, fy, vx: 0, vy: 0 });
    });
    bottom = Math.max(bottom, y + height);
    x += width + 40;
  }
  // Centre short groups alongside tall ones so fan-out starts near the middle.
  const positions = new Map(nodes.map((node) => [node.id, node]));
  for (let offset = 0; offset < regions.length; offset += columns) {
    const row = regions.slice(offset, offset + columns);
    const tallest = Math.max(...row.map((r) => r.height));
    for (const box of row) {
      const shift = (tallest - box.height) / 2;
      box.y += shift;
      for (const id of box.ids) {
        const node = positions.get(id)!;
        node.y = node.fy = node.y! + shift;
      }
    }
  }
  return {
    regions,
    model: {
      ...model,
      nodes,
      links: model.links.map((link) => ({
        ...link,
        source: endpointId(link.source)!,
        target: endpointId(link.target)!,
      })),
    },
  };
}

export function paintRegions(
  ctx: CanvasRenderingContext2D,
  zoom: number,
  regions: Region[],
  visible: ReadonlySet<string>,
  theme: GraphTheme,
) {
  ctx.save();
  for (const box of regions) {
    const count = box.ids.filter((id) => visible.has(id)).length;
    if (!count) continue;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.width, box.height, 16);
    ctx.fillStyle = theme.ring;
    ctx.globalAlpha = 0.045;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1 / zoom;
    ctx.stroke();
    const font = Math.min(18, 13 / zoom);
    ctx.font = `600 ${font}px ui-sans-serif,system-ui,sans-serif`;
    ctx.fillStyle = theme.foreground;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const label = box.name.length > 42 ? box.name.slice(0, 39) + "…" : box.name;
    ctx.fillText(label + "  ·  " + count, box.x + 14, box.y + 21, box.width - 28);
  }
  ctx.restore();
}
