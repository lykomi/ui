import { useEffect, useRef, useState } from "react";
import type { ExpansionSource } from "./exploration.ts";
import type { GraphPayload } from "./model.ts";

export function useNeighbourhoodPage(data: GraphPayload, source?: ExpansionSource) {
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const cursor = data.meta?.continuation;
  const root = data.nodes.find((node) => node.id === data.meta?.continuationRoot);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [source],
  );

  if (!root || typeof cursor !== "string" || !source?.loadMore || !source.addPage) return undefined;
  const { loadMore, addPage } = source;
  return {
    loading: loading && request.current !== null,
    error,
    load: async () => {
      if (request.current) return;
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      setError(undefined);
      try {
        const page = await loadMore(root, cursor, controller.signal);
        controller.signal.throwIfAborted();
        if (page.meta?.continuation === cursor || !addPage(page, cursor))
          throw new Error("The neighbourhood did not advance");
      } catch {
        if (!controller.signal.aborted) setError("Could not load more connections. Try again.");
      } finally {
        if (request.current === controller) {
          request.current = null;
          setLoading(false);
        }
      }
    },
  };
}
