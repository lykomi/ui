import { GraphDropdown, directions } from "./graph-dropdown.tsx";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, LoaderCircle, X } from "lucide-react";
import { expansionSlice, type ExpansionSource, type ExpansionFilter } from "./exploration.ts";
import {
  relationshipName,
  primaryLabel,
  resolveCaption,
  type GraphNode,
  type GraphPayload,
} from "./model.ts";

export function GraphExpand({
  node,
  base,
  onDiscover,
  source,
  initial,
  captionKeys,
  onClose,
  onAdded,
}: {
  node: GraphNode;
  base: GraphPayload;
  onDiscover?: (graph: GraphPayload, anchor?: string) => void;
  source: ExpansionSource;
  initial: ExpansionFilter;
  captionKeys?: Record<string, string>;
  onClose: () => void;
  onAdded: (slice: GraphPayload) => void;
}) {
  const [workspace, setWorkspace] = useState("");
  const [kind, setKind] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ExpansionFilter>(initial);
  const [types, setTypes] = useState(
    () => new Set(base.edges.flatMap((e) => (e.type ? [e.type] : []))),
  );
  const [result, setResult] = useState<GraphPayload | null>();
  const [chosen, setChosen] = useState(new Set<string>());
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const { load } = source;
  useEffect(() => {
    let current = true;
    setQuery("");
    setWorkspace("");
    setKind("");
    const controller = new AbortController();
    setResult(undefined);
    setError(false);
    void load(node, filter, controller.signal)
      .then((payload) => {
        if (!current) return;
        setResult(payload);
        if (payload)
          onDiscover?.(
            payload,
            filter.direction === "both" &&
              filter.perspective !== "structure" &&
              !filter.relationshipType
              ? node.id
              : undefined,
          );
        if (payload)
          setTypes(
            (prev) => new Set([...prev, ...payload.edges.flatMap((e) => (e.type ? [e.type] : []))]),
          );
        if (payload)
          setChosen(new Set(expansionSlice(payload, base, node.id, filter).edges.map((e) => e.id)));
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [node, base, load, filter, retry, onDiscover]);
  const legend = { ...base.legend, ...result?.legend };
  const labels = new Map(Object.entries(legend));
  const keys = new Map([...labels].map(([label, hint]) => [label, hint.captionKey]));
  for (const [label, key] of Object.entries(captionKeys ?? {})) keys.set(label, key);
  const available = result && expansionSlice(result, base, node.id, filter);
  const byId = new Map(available?.nodes.map((n) => [n.id, n]));
  const search = query.trim().toLowerCase();
  const captions = new Map<string, string>();
  const spaces = new Map<string, { name: string; count: number }>(),
    kinds = new Map<string, { name: string; count: number }>();
  const typeCounts = new Map<string, number>();
  function count(map: typeof spaces, id: string, name: string) {
    map.set(id, { name, count: (map.get(id)?.count ?? 0) + 1 });
  }
  const workspaceKey = (n: GraphNode) =>
    String(n.properties?.sourceWorkspaceId || n.workspaceName || "");
  const matches = (available?.edges ?? []).filter((e) => {
    const other = byId.get(e.source === node.id ? e.target : e.source);
    if (e.type) typeCounts.set(e.type, (typeCounts.get(e.type) ?? 0) + 1);
    if (other) {
      const key = primaryLabel(other);
      if (other.workspaceName) count(spaces, workspaceKey(other), other.workspaceName);
      if (key) count(kinds, key, labels.get(key)?.name ?? key);
    }
    const caption = other
      ? resolveCaption(other, keys.get(primaryLabel(other)))
      : e.caption || "Related";
    captions.set(e.id, caption);
    if (workspace && (!other || workspaceKey(other) !== workspace)) return false;
    if (kind && (!other || primaryLabel(other) !== kind)) return false;
    return (
      !search ||
      other?.workspaceName?.toLowerCase().includes(search) ||
      caption.toLowerCase().includes(search) ||
      (e.type ?? "").split("_").join(" ").toLowerCase().includes(search)
    );
  });
  const groups = new Map<string, string[]>();
  for (const e of matches) {
    const name = e.type || "Related";
    const group = groups.get(name) ?? [];
    group.push(e.id);
    groups.set(name, group);
  }
  function toggle(ids: string[]) {
    setChosen((prev) => {
      const next = new Set(prev);
      const all = ids.every((id) => prev.has(id));
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }
  // Only checked rows visible in the preview are committed.
  const visibleChoice = new Set(matches.filter((e) => chosen.has(e.id)).map((e) => e.id));
  const selected = result && expansionSlice(result, base, node.id, filter, visibleChoice);
  const known = new Set(base.nodes.map((n) => n.id));
  const added = selected?.nodes.filter((n) => !known.has(n.id)).length ?? 0;
  const links = selected?.edges.length ?? 0;
  return (
    <section
      aria-label="Expand connections"
      className="mb-4 space-y-3 rounded-xl border border-border bg-muted/30 p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <strong>Expand connections</strong>
        <button type="button" onClick={onClose} aria-label="Cancel expansion">
          <X className="size-4" />
        </button>
      </div>
      <div className="flex gap-2">
        <GraphDropdown
          label="Expansion category"
          value={filter.perspective}
          className="flex-1"
          options={
            [
              { value: "connections", label: "Connections" },
              { value: "structure", label: "Structure" },
              { value: "all", label: "All" },
            ] as const
          }
          onChange={(perspective) =>
            setFilter({ ...filter, perspective, relationshipType: undefined })
          }
        />
        <GraphDropdown
          label="Expansion direction"
          value={filter.direction}
          className="flex-1"
          options={directions}
          onChange={(direction) => setFilter({ ...filter, direction })}
        />
      </div>
      {types.size > 1 && (
        <GraphDropdown
          label="Expansion relationship type"
          value={filter.relationshipType ?? ""}
          className="w-full"
          options={[
            { value: "", label: "All types in category" },
            ...[...types].map((value) => ({
              value,
              label:
                relationshipName({ type: value }) +
                (typeCounts.has(value) ? " · " + typeCounts.get(value) : ""),
            })),
          ]}
          onChange={(value) =>
            setFilter({ ...filter, relationshipType: value || undefined, perspective: "all" })
          }
        />
      )}
      {error ? (
        <button type="button" onClick={() => setRetry((r) => r + 1)}>
          Could not load. Retry
        </button>
      ) : result === undefined ? (
        <p role="status" className="flex gap-2">
          <LoaderCircle className="size-4 animate-spin" />
          Checking neighbours…
        </p>
      ) : result === null ? (
        <p>Direct expansion unavailable. Ask AI to explore this node.</p>
      ) : (
        <>
          {result.truncated && (
            <p role="status">Partial results. Counts cover only the returned page.</p>
          )}
          {available?.edges.length === 0 ? (
            <div className="space-y-2">
              <p role="status">No new links in this selection.</p>
              {filter.relationshipType || filter.direction !== "both" ? (
                <button
                  type="button"
                  className="font-medium text-primary"
                  onClick={() => setFilter({ direction: "both", perspective: filter.perspective })}
                >
                  Check both ways and all types
                </button>
              ) : filter.perspective !== "all" ? (
                <button
                  type="button"
                  className="font-medium text-primary"
                  onClick={() =>
                    setFilter({
                      direction: "both",
                      perspective:
                        filter.perspective === "connections" ? "structure" : "connections",
                    })
                  }
                >
                  {filter.perspective === "connections" ? "Explore structure" : "Check connections"}
                </button>
              ) : (
                <p className="text-muted-foreground">Try expanding another node.</p>
              )}
            </div>
          ) : (
            <>
              {[
                { map: spaces, value: workspace, change: setWorkspace, label: "workspaces" },
                { map: kinds, value: kind, change: setKind, label: "item types" },
              ].map(({ map, value, change, label }) => {
                return map.size > 1 ? (
                  <GraphDropdown
                    key={label}
                    label={"Filter " + label}
                    value={value}
                    onChange={change}
                    className="w-full"
                    options={[
                      { value: "", label: "All " + label },
                      ...[...map].map(([value, { name, count }]) => ({
                        value,
                        label: name + " · " + count,
                      })),
                    ]}
                  />
                ) : null;
              })}
              {!matches.length && (workspace || kind) && (
                <button
                  type="button"
                  className="text-primary"
                  onClick={() => {
                    setWorkspace("");
                    setKind("");
                    setQuery("");
                  }}
                >
                  No matches · Clear filters
                </button>
              )}
              {(available?.edges.length ?? 0) > 6 && (
                <div className="space-y-1.5">
                  <input
                    type="search"
                    aria-label="Search neighbours"
                    placeholder="Find a neighbour or relationship…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                  />
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span role="status">
                      {search
                        ? matches.length + (matches.length === 1 ? " match · " : " matches · ")
                        : ""}
                      {visibleChoice.size} selected
                    </span>
                    {matches.length > 0 && (
                      <button
                        type="button"
                        className="font-medium text-primary"
                        onClick={() => toggle(matches.map((e) => e.id))}
                      >
                        {visibleChoice.size === matches.length
                          ? "Clear selection"
                          : "Select all shown"}
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div className="max-h-60 space-y-2 overflow-auto">
                {[...groups].map(([name, ids]) => (
                  <div key={name}>
                    <button
                      type="button"
                      className="flex w-full justify-between py-1 font-semibold"
                      onClick={() => toggle(ids)}
                    >
                      {relationshipName({ type: name })}{" "}
                      <span>
                        {ids.filter((id) => chosen.has(id)).length} / {ids.length}
                      </span>
                    </button>
                    {matches
                      .filter((e) => (e.type || "Related") === name)
                      .map((e) => {
                        const outgoing = e.source === node.id;

                        const peer = byId.get(outgoing ? e.target : e.source);
                        const type = peer && primaryLabel(peer);
                        const context = [
                          type && (labels.get(type)?.name ?? type),
                          peer?.workspaceName,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        const Icon = outgoing ? ArrowUpRight : ArrowDownLeft;
                        return (
                          <label
                            key={e.id}
                            className="flex cursor-pointer items-center gap-2 rounded-md p-1.5 hover:bg-accent"
                          >
                            <input
                              type="checkbox"
                              checked={chosen.has(e.id)}
                              onChange={() => toggle([e.id])}
                            />
                            <Icon
                              aria-label={outgoing ? "Outgoing" : "Incoming"}
                              className="size-3 shrink-0"
                            />
                            <span className="min-w-0" title={captions.get(e.id)}>
                              <span className="line-clamp-2 break-words">{captions.get(e.id)}</span>
                              {context && (
                                <span className="block truncate text-muted-foreground">
                                  {context}
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={!selected?.edges.length}
                className="w-full rounded-md bg-primary px-2 py-2 font-medium text-primary-foreground disabled:opacity-50"
                onClick={() => {
                  if (selected?.edges.length) {
                    source.add(selected);
                    onAdded(selected);
                  }
                }}
              >
                Add selection · {added} new {added === 1 ? "node" : "nodes"} · {links}{" "}
                {links === 1 ? "link" : "links"}
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
