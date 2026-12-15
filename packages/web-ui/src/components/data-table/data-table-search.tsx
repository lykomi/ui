/**
 * The toolbar's search box. What the user typed lives in the box; each
 * keystroke goes to `onSearch`. While nothing it asked for is outstanding the
 * box shows `value`, the host's search text.
 *
 * Binding the box to the table's `globalFilter` lost keystrokes. A host that
 * keeps the table state elsewhere commits it later than the key press (React
 * Router applies a navigation inside a transition), so React put the old value
 * back after every keystroke and fast typing kept only the last character.
 *
 * So the box keeps the texts it asked for and has not seen back, oldest first.
 * A host render whose text is among them is an echo: it retires that request
 * and every older one, and the box keeps its own text. Any other text is news
 * from outside the toolbar (an agent tool, a link that sets the query) and
 * replaces the box. With nothing outstanding the box shows the host's text on
 * every commit, also when it did not change: a host can fold a keystroke and
 * the next request into "no change to the search".
 *
 * The toolbar's Reset asks through the box (`set("")`) instead of around it,
 * so clearing the search is one more request of the box's own: it shows at
 * once, and an older keystroke the host shows afterwards is an echo rather
 * than news.
 *
 * This only works if `value` is what the host rendered — the toolbar reads it
 * during its own render, which the host drives — and not the table's
 * in-between state, which already holds the newest request. The check runs
 * after commit, never during render, so a render React throws away cannot
 * retire a request.
 */
import { Search } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { Input } from "@lykomi/web-primitives";

export interface DataTableSearchHandle {
  /** Ask for `text` as if the user had typed it. */
  set: (text: string) => void;
}

export interface DataTableSearchProps {
  /** The search text as the host last rendered it. */
  value: string;
  onSearch: (value: string) => void;
  placeholder: string;
  ref?: Ref<DataTableSearchHandle>;
}

export function DataTableSearch({ value, onSearch, placeholder, ref }: DataTableSearchProps) {
  const [draft, setDraft] = useState(value);
  const pending = useRef<string[]>([]);
  const seen = useRef(value);

  const set = (text: string) => {
    setDraft(text);
    pending.current.push(text);
    onSearch(text);
  };
  useImperativeHandle(ref, () => ({ set }));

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
        onChange={(event) => set(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-full pl-8"
      />
    </div>
  );
}
