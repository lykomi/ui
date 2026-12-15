/**
 * The toolbar's search box. What the user typed lives in the box; each
 * keystroke goes to `onSearch`, and `value` is shown only when it changes for
 * some other reason.
 *
 * Binding the box to the table's `globalFilter` lost keystrokes. A host that
 * keeps the table state elsewhere commits it later than the key press (React
 * Router applies a navigation inside a transition), so React put the old value
 * back after every keystroke and fast typing kept only the last character.
 *
 * Telling "the host caught up" from "something else changed it" (Reset, the
 * back button, an agent tool) needs the values sent and not yet seen back,
 * oldest first: a value found there is an echo, anything else is news and
 * replaces the box. That only works if `value` is what the host rendered —
 * the toolbar reads it during its own render, which the host drives — and not
 * the table's in-between state, which already holds the newest keystroke. The
 * check runs after commit, never during render, so a render React throws away
 * cannot consume an echo.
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

  useLayoutEffect(() => {
    const echo = pending.current.indexOf(value);
    if (echo >= 0) {
      pending.current.splice(0, echo + 1);
      return;
    }
    pending.current = [];
    setDraft(value);
  }, [value]);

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
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-full pl-8"
      />
    </div>
  );
}
