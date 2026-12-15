/**
 * The toolbar's search box. What the user typed lives in the box; each
 * keystroke goes to `onSearch`. While nothing typed is outstanding the box
 * shows `value`, the host's search text.
 *
 * Binding the box to the table's `globalFilter` lost keystrokes. A host that
 * keeps the table state elsewhere commits it later than the key press (React
 * Router applies a navigation inside a transition), so React put the old value
 * back after every keystroke and fast typing kept only the last character.
 *
 * So the box keeps the values it sent and has not seen back, oldest first. A
 * host render whose text is among them is an echo: it retires that request and
 * every older one, and the box keeps what was typed. Any other text is news
 * (Reset, the back button, an agent tool) and replaces the box. With nothing
 * outstanding the box shows the host's text on every commit, also when that
 * text did not change: a host can fold a keystroke and a Reset into "no change
 * to the search", and the box still has to come back.
 *
 * This only works if `value` is what the host rendered — the toolbar reads it
 * during its own render, which the host drives — and not the table's
 * in-between state, which already holds the newest keystroke. The check runs
 * after commit, never during render, so a render React throws away cannot
 * retire a request.
 *
 * A host may never show a request back at all (typing `a` and deleting it can
 * reach it as no change). Such an entry would make a later outside change to
 * the same text look like an echo, so the list only lives while the user is
 * typing and is dropped on blur; clicking Reset blurs the box first.
 */
import { Search } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Input } from "@lykomi/web-primitives";

export interface DataTableSearchProps {
  /** The search text as the host last rendered it. */
  value: string;
  onSearch: (value: string) => void;
  placeholder: string;
}

export function DataTableSearch({ value, onSearch, placeholder }: DataTableSearchProps) {
  const [draft, setDraft] = useState(value);
  const pending = useRef<string[]>([]);
  const seen = useRef(value);

  // Every commit, not only when `value` changes: a host can settle on the
  // text it already showed (the typed text and a Reset folded together), and
  // the box must still come back to it.
  useLayoutEffect(() => {
    if (value !== seen.current) {
      seen.current = value;
      const echo = pending.current.indexOf(value);
      if (echo >= 0) pending.current.splice(0, echo + 1);
      else pending.current = [];
    }
    if (pending.current.length === 0 && value !== draft) setDraft(value);
  });

  return (
    <div className="relative min-w-0 flex-[1_1_160px] max-w-[250px]">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          pending.current.push(next);
          onSearch(next);
        }}
        onBlur={() => {
          pending.current = [];
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-full pl-8"
      />
    </div>
  );
}
