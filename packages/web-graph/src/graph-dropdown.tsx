import { ChevronDown } from "lucide-react";
import { cn } from "@lykomi/web-primitives";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
} from "@lykomi/web-ui/dropdown-menu";

export const directions = [
  { value: "both", label: "Both ways" },
  { value: "incoming", label: "Incoming" },
  { value: "outgoing", label: "Outgoing" },
] as const;

export function GraphDropdown<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; separator?: boolean }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const selected = options.find((option) => option.value === value) ?? options[0];
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        type="button"
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex h-7 min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent",
          className,
        )}
      >
        <span className="truncate">{selected?.label}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        portalContainer={typeof document === "undefined" ? undefined : document.fullscreenElement}
        align="start"
        aria-label={label}
        className="max-w-80 text-xs"
      >
        {options.flatMap((option) => [
          option.separator ? <DropdownMenuSeparator key={"sep:" + option.value} /> : null,
          <DropdownMenuCheckboxItem
            key={"item:" + option.value}
            textValue={option.label}
            checked={option.value === selected?.value}
            onSelect={() => onChange(option.value)}
            className="text-xs"
          >
            <span className="truncate">{option.label}</span>
          </DropdownMenuCheckboxItem>,
        ])}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
