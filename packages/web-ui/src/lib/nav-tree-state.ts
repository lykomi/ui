import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

// Branches belong to this document's working set. Persistent group preferences
// (for example a collapsed Admin section) deliberately use separate storage.
const expanded = new Map<string, boolean>();
// The same destination can appear in both navigation surfaces. Notify
// those rows together without redrawing every unrelated branch.
const listeners = new Map<string, Set<() => void>>();

export function useTreeExpanded(
  to: string,
  inside: boolean,
  onExpandedChange?: (expanded: boolean) => void,
  forceClosed = false,
  forceOpen = false,
): [boolean, (expanded: boolean) => void] {
  const subscribe = useCallback(
    (listener: () => void) => {
      const branch = listeners.get(to) ?? new Set<() => void>();
      listeners.set(to, branch);
      branch.add(listener);
      return () => {
        branch.delete(listener);
        if (!branch.size) listeners.delete(to);
      };
    },
    [to],
  );
  const read = () => expanded.get(to);
  const choice = useSyncExternalStore(subscribe, read, read);
  // Heading/hidden presentation never overwrites the user's disclosure choice.
  const isExpanded = !forceClosed && (forceOpen || (choice ?? inside));
  const callback = useRef(onExpandedChange);
  callback.current = onExpandedChange;
  const available = Boolean(onExpandedChange);
  const reported = useRef<{ to: string; expanded: boolean; available: boolean } | null>(null);
  const setExpanded = (value: boolean) => {
    if (expanded.get(to) === value) return;
    expanded.set(to, value);
    listeners.get(to)?.forEach((notify) => notify());
  };
  useEffect(() => {
    if (inside && !forceClosed && !forceOpen && !expanded.has(to)) setExpanded(true);
  }, [inside, to, forceClosed, forceOpen]);
  useEffect(() => {
    const previous = reported.current;
    if (previous?.to === to && previous.expanded === isExpanded && previous.available === available)
      return;
    reported.current = { to, expanded: isExpanded, available };
    callback.current?.(isExpanded);
  }, [isExpanded, to, available]);
  return [isExpanded, setExpanded];
}
