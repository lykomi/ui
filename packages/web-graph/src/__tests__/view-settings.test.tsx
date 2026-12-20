import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NodePreview } from "../node-preview.tsx";
import { restoreView, viewKey } from "../view-settings.ts";
import { emptyGraphPayload } from "../model.ts";
const a = { id: "a", properties: { sysKey: "one" }, labels: ["Topic"] };
const b = { id: "b", properties: { sysKey: "two" }, labels: ["Document"] };
const data = {
  ...emptyGraphPayload(),
  nodes: [a, b],
  edges: [{ id: "e", source: "a", target: "b", type: "HAS_CHILD" }],
};
it("restores presentation against live keys and drops ambiguous or missing traces", () => {
  const settings = {
    layout: "tree" as const,
    trace: { from: viewKey(a)!, to: viewKey(b), cards: true },
    hiddenLabels: ["Old"],
    relation: "#HAS_CHILD",
  };
  expect(restoreView({ ...data, nodes: [{ ...a, id: "new" }, b] }, settings)).toMatchObject({
    layout: "tree",
    hiddenLabels: [],
    relation: "#HAS_CHILD",
    trace: { from: "new", to: "b" },
    cards: true,
  });
  for (const nodes of [[a], [a, b, { ...b, id: "alias" }]])
    expect(restoreView({ ...data, nodes }, settings).trace).toBeUndefined();
  expect(restoreView(data, { hiddenLabels: ["Document"] }).hiddenLabels).toEqual(["Document"]);
  expect(restoreView(data, { hiddenLabels: ["Document", "Topic"] }).hiddenLabels).toEqual([]);
});
it.each([
  [198, "top:238px"],
  [202, "bottom:238px"],
])("reserves the node radius at the midline %i", (y, expected) => {
  const noop = vi.fn();
  const html = renderToStaticMarkup(
    <NodePreview
      node={a}
      gap={40}
      x={300}
      y={Number(y)}
      width={600}
      height={400}
      caption="Topic"
      kind="Folder"
      options={{
        inspect: noop,
        explore: noop,
        workspaceForNode: () => ({ name: "Library", open: noop }),
      }}
      more={false}
      close={noop}
      hold={noop}
      leave={noop}
    />,
  );
  expect(html).toContain(expected);
  expect(html).toContain("Open workspace Library");
});
