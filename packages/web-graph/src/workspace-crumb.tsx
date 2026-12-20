import type { GraphNode } from "./model.ts";
import type { GraphWorkspaceResolver } from "./view-settings.ts";
export function WorkspaceCrumb({
  node,
  resolve,
}: {
  node: GraphNode;
  resolve?: GraphWorkspaceResolver;
}) {
  const workspace = resolve?.(node);
  const name = workspace?.name || node.workspaceName;
  if (!name) return null;
  return workspace?.open ? (
    <button
      type="button"
      className="min-w-0 truncate text-primary hover:underline"
      title={name}
      aria-label={"Open workspace " + name}
      onClick={workspace.open}
    >
      {name}
    </button>
  ) : (
    <span className="min-w-0 truncate" title={name}>
      {name}
    </span>
  );
}
