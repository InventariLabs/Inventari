import type { LucideIcon } from "lucide-react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

export interface TabTile {
  value: string;
  label: string;
  icon: LucideIcon;
}

interface TabTilesProps {
  tiles: readonly TabTile[];
  /** What the tiles choose between, for a screen reader. */
  "aria-label": string;
}

/**
 * The tabs of a phone page as small tiles, icon over word, in one row
 * (UI_GUIDELINES §11.10). Stands inside `Tabs` in place of `TabsList`, with a
 * `TabsContent` for each tile under it.
 *
 * The tiles share the row equally until a long word needs more, and a row too
 * narrow for the words breaks rather than cutting one.
 */
export function TabTiles({ tiles, ...props }: TabTilesProps) {
  return (
    <TabsPrimitive.List {...props} className="flex flex-wrap gap-2">
      {tiles.map(({ value, label, icon: Icon }) => (
        <TabsPrimitive.Trigger
          key={value}
          value={value}
          className={cn(
            "flex min-h-record-row min-w-max flex-1 basis-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "data-[state=active]:border-primary-500 data-[state=active]:bg-primary-50 data-[state=active]:font-medium data-[state=active]:text-on",
            "data-[state=inactive]:border-border data-[state=inactive]:bg-surface-card data-[state=inactive]:text-on-secondary",
          )}
        >
          <Icon size={20} aria-hidden="true" />
          {label}
        </TabsPrimitive.Trigger>
      ))}
    </TabsPrimitive.List>
  );
}
