import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { connectionSlice, discover } from "./connection-search.ts";
import type { ExpansionSource } from "./exploration.ts";
import { mergeGraphPayloads, type GraphPayload } from "./model.ts";

type Search = {
  from: string;
  to: string;
  data: GraphPayload;
  source: ExpansionSource;
  available: GraphPayload;
  outcome?: "failed";
};

export function usePathAlternatives(
  data: GraphPayload,
  source: ExpansionSource | undefined,
  trace: { from?: string; to?: string } | undefined,
  finding: string | undefined,
  setNotice: (message: string) => void,
) {
  const [job, setJob] = useState<Search>();

  function search(from: string, to: string, available: GraphPayload) {
    if (source) setJob({ from, to, data, source, available });
  }
  const active =
    job &&
    !finding &&
    trace?.from === job.from &&
    trace.to === job.to &&
    job.data === data &&
    job.source === source;
  useEffect(() => {
    if (!job) return;
    if (!active) {
      setJob(undefined);
      return;
    }
    if (job.outcome) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function run({ from, to, source, data, available }: Search) {
      try {
        const a = data.nodes.find((n) => n.id === from);
        const b = data.nodes.find((n) => n.id === to);
        if (!a || !b) return;
        const server = await source.paths?.(a, b, signal, "alternatives");
        if (signal.aborted) return;
        const seed = available === data ? data : mergeGraphPayloads(available, data);
        const result = server
          ? { graph: mergeGraphPayloads(seed, server), partial: !!server.truncated }
          : await discover(seed, a, source, signal, b);
        if (signal.aborted) return;
        const slice = connectionSlice(result.graph, from, to);
        const known = new Set(data.edges.map((e) => e.id));
        if (slice?.edges.some((e) => !known.has(e.id)) && source.add(slice) === false) {
          return "failed" as const;
        }
        if (result.partial) setNotice("Search limits reached. More paths may exist.");
      } catch {
        return "failed" as const;
      }
    }
    void run(job).then((outcome) => {
      if (!signal.aborted)
        setJob((current) =>
          current !== job ? current : outcome ? { ...job, outcome } : undefined,
        );
    });
    return () => controller.abort();
  }, [job, active, setNotice]);
  const status =
    active && job ? (
      <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        {!job.outcome ? (
          <>
            <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
            Finding alternative paths…
          </>
        ) : (
          <>
            Couldn’t load alternatives.{" "}
            <button
              type="button"
              className="font-medium text-primary underline"
              onClick={() => search(job.from, job.to, job.available)}
            >
              Retry
            </button>
          </>
        )}
      </div>
    ) : null;
  return { search, status };
}
