import { useEffect, useState } from "react";
import { Undo2, Redo2 } from "lucide-react";

// Keep only navigation settings. Never retain graph payloads or replay host reads.
export function useExplorationHistory<T>(
  current: T,
  restore: (value: T) => void,
  enabled: boolean,
  scope: string,
  previous?: (value: T) => T[],
) {
  const key = JSON.stringify(current);
  const [timeline, setTimeline] = useState(() => {
    const entries = [...(previous?.(current) ?? []).slice(-39), current]
      .map((value) => ({ key: JSON.stringify(value), current: value }))
      .filter((entry, i, all) => entry.key !== all[i + 1]?.key);
    return { scope, entries, index: entries.length - 1 };
  });
  useEffect(() => {
    if (!enabled) return;
    setTimeline((prev) => {
      if (scope !== prev.scope) return { scope, entries: [{ key, current }], index: 0 };
      if (prev.entries[prev.index]?.key === key) return prev;
      const entries = [...prev.entries.slice(0, prev.index + 1), { key, current }].slice(-40);
      return { scope, entries, index: entries.length - 1 };
    });
  }, [enabled, key, scope, current]);
  if (!enabled || timeline.scope !== scope || timeline.entries.length < 2) return null;
  return (
    <div
      role="group"
      aria-label="Exploration history"
      className="inline-flex rounded-md border bg-background"
    >
      {[-1, 1].map((delta) => {
        const index = timeline.index + delta;
        const next = timeline.entries[index];
        const label = delta < 0 ? "Back in exploration" : "Forward in exploration";
        const Icon = delta < 0 ? Undo2 : Redo2;
        return (
          <button
            key={delta}
            type="button"
            aria-label={label}
            title={label}
            disabled={!next}
            className="rounded-md p-1.5 hover:bg-accent disabled:opacity-40"
            onClick={() => {
              if (next) {
                setTimeline({ ...timeline, index });
                restore(next.current);
              }
            }}
          >
            <Icon className="size-3.5" />
          </button>
        );
      })}
    </div>
  );
}
