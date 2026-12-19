import { GraphDropdown, directions } from "./graph-dropdown.tsx";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, LoaderCircle, X } from "lucide-react";
import { expansionSlice, type ExpansionSource, type ExpansionFilter } from "./exploration.ts";
import { primaryLabel, resolveCaption, type GraphNode, type GraphPayload } from "./model.ts";

export function GraphExpand({
  node,
  base,
  source,
  initial,
  captionKeys,
  onClose,
  onAdded,
}: {
  node: GraphNode;
  base: GraphPayload;
  source: ExpansionSource;
  initial: ExpansionFilter;
  captionKeys?: Record<string, string>;
  onClose: () => void;
  onAdded: () => void;
}) {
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
    setResult(undefined);
    setError(false);
    void load(node, filter)
      .then((payload) => {
        if (!current) return;
        setResult(payload);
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
    };
  }, [node, base, load, filter, retry]);
  const legend = { ...base.legend, ...result?.legend };
  const keys = new Map(Object.entries(legend).map(([label, hint]) => [label, hint.captionKey]));
  for (const [label, key] of Object.entries(captionKeys ?? {})) keys.set(label, key);
  const available = result && expansionSlice(result, base, node.id, filter);
  const byId = new Map(available?.nodes.map((n) => [n.id, n]));
  const groups = new Map<string, string[]>();
  for (const e of available?.edges ?? []) {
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
  const selected = result && expansionSlice(result, base, node.id, filter, chosen);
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
            ...[...types].map((value) => ({ value, label: value })),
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
            <p role="status">No new links in this selection. Try another category or direction.</p>
          ) : (
            <>
              <div className="max-h-60 space-y-2 overflow-auto">
                {[...groups].map(([name, ids]) => (
                  <div key={name}>
                    <button
                      type="button"
                      className="flex w-full justify-between py-1 font-semibold"
                      onClick={() => toggle(ids)}
                    >
                      {name.split("_").join(" ")}{" "}
                      <span>
                        {ids.filter((id) => chosen.has(id)).length} / {ids.length}
                      </span>
                    </button>
                    {available?.edges
                      .filter((e) => (e.type || "Related") === name)
                      .map((e) => {
                        const outgoing = e.source === node.id;
                        const other = byId.get(outgoing ? e.target : e.source);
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
                            <span className="truncate">
                              {other
                                ? resolveCaption(other, keys.get(primaryLabel(other)))
                                : e.caption || "Related"}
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
                    onAdded();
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
