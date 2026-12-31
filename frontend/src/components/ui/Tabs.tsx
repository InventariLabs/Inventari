import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";
import {
  edgeMask,
  SCROLL_TRACK,
  ScrollArrows,
  useScrollEdges,
} from "@/components/ui/scrollCue";
import { useRevealCurrent } from "@/components/ui/useRevealCurrent";

interface TabsProps {
  defaultValue: string;
  value?: string;
  onValueChange?: (value: string) => void;
  children: React.ReactNode;
  className?: string;
  /** Which arrow keys move between tabs; set it when the list is laid out as a column. */
  orientation?: "horizontal" | "vertical";
  /**
   * Pass `false` when no `TabsContent` sits under this root (a filter or view
   * switch): Radix stamps `aria-controls` regardless, pointing at a missing id.
   */
  panels?: boolean;
}

/** Whether the triggers under this root have panels to point at. */
const TabsPanelsContext = React.createContext(true);

/** Whether the triggers under this root stand in a column. */
const TabsVerticalContext = React.createContext(false);

const Tabs = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Root>,
  TabsProps
>(
  (
    {
      defaultValue,
      value,
      onValueChange,
      children,
      className,
      orientation,
      panels = true,
    },
    ref,
  ) => {
    const [internalValue, setInternalValue] = React.useState(defaultValue);
    const activeTab = value ?? internalValue;

    const handleValueChange = (newValue: string) => {
      setInternalValue(newValue);
      onValueChange?.(newValue);
    };

    return (
      <TabsPrimitive.Root
        ref={ref}
        value={activeTab}
        onValueChange={handleValueChange}
        defaultValue={defaultValue}
        orientation={orientation}
        className={className}
      >
        <TabsVerticalContext.Provider value={orientation === "vertical"}>
          <TabsPanelsContext.Provider value={panels}>
            {children}
          </TabsPanelsContext.Provider>
        </TabsVerticalContext.Provider>
      </TabsPrimitive.Root>
    );
  },
);
Tabs.displayName = "Tabs";

interface TabsListProps extends React.ComponentPropsWithoutRef<
  typeof TabsPrimitive.List
> {
  /**
   * Tabs that overflow scroll sideways with an arrow hinting at more. On by
   * default; never for a column.
   */
  scrollable?: boolean;
  /**
   * From `md:`, overflowing tabs wrap so each label is whole; below it they
   * scroll, as a phone cannot spare more rows.
   */
  wrap?: boolean;
}

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  TabsListProps
>(({ className, scrollable = true, wrap = false, children, ...props }, ref) => {
  const vertical = React.useContext(TabsVerticalContext);
  const scrolls = scrollable && !vertical;
  const trackRef = React.useRef<HTMLDivElement>(null);
  const { edges, measure } = useScrollEdges(trackRef, children);
  // A link may open a tab that stands past the edge of the strip.
  useRevealCurrent(trackRef, '[role="tab"][data-state="active"]', measure);
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        // The bar is as tall as its tabs plus padding; a fixed 40px would clip
        // the active ring of default-size tabs. On a phone or touch there is no
        // vertical padding and tabs draw their rings inside.
        "inline-flex h-auto items-center rounded-xl bg-surface-raised/50 px-1.5 py-0 md:py-1.5 touch:py-0 text-on-secondary",
        // `safe center`: plain `justify-center` in a scroller puts the first tab
        // at an unreachable negative offset. Wrapped rows start left.
        wrap ? "justify-start" : "[justify-content:safe_center]",
        // `whitespace-nowrap` tabs would push a phone page sideways, so the bar
        // stops at its given width and scrolls, or wraps from `md:` when asked.
        wrap && "max-w-full md:flex-wrap",
        scrolls && "relative max-w-full",
        className,
      )}
      {...props}
    >
      {scrolls ? (
        <>
          {/* The tabs scroll on a track inside the bar: the fade is a mask, and
              on the bar itself it would eat the pill's own corners. */}
          <div
            ref={trackRef}
            onScroll={measure}
            style={edgeMask(edges, true)}
            className={cn(
              SCROLL_TRACK,
              // Room for the outer rings from `md:` and for hit targets on a
              // phone, taken back with negative margin.
              "scroll-px-14 max-md:-my-1 max-md:py-1 md:-m-1.5 md:p-1.5 md:touch:m-0 md:touch:p-0",
              // The track fills a bar its caller made wider than the tabs, so
              // triggers that ask to share that width still can.
              "flex min-w-0 flex-auto items-center [justify-content:safe_center]",
              // From `md:` a wrapping bar lays the tabs out itself, as if the
              // track were not there.
              wrap && "md:contents",
            )}
          >
            {children}
          </div>
          <ScrollArrows trackRef={trackRef} edges={edges} />
        </>
      ) : (
        children
      )}
    </TabsPrimitive.List>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

interface TabsTriggerProps extends React.ComponentPropsWithoutRef<
  typeof TabsPrimitive.Trigger
> {
  icon?: React.ReactNode;
  size?: "sm" | "default";
}

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  TabsTriggerProps
>(({ className, icon, children, size, ...props }, ref) => {
  const hasPanels = React.useContext(TabsPanelsContext);
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      // Radix spreads these props after its own, so `undefined` here removes
      // the reference it would make to a panel that is never mounted.
      {...(!hasPanels && { "aria-controls": undefined })}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium ring-offset-background transition-all duration-200 md:overflow-hidden",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        "disabled:pointer-events-none disabled:opacity-50",
        // Card background and ring mark "active"; the label stays neutral, as
        // `primary-600` fails contrast in dark mode and profiles repaint it.
        "data-[state=active]:bg-surface-card data-[state=active]:text-on data-[state=active]:font-semibold data-[state=active]:shadow-sm",
        "data-[state=inactive]:text-on-secondary data-[state=inactive]:hover:text-on data-[state=inactive]:hover:bg-surface-card/50",
        // A short label like "All" is narrower than a thumb, so the width has a
        // floor of its own. The compact tab above `md:` is for a mouse.
        "hit-y h-control-sm min-w-touch md:h-auto md:min-w-0 max-md:[&>svg]:size-3.5",
        size === "sm"
          ? "px-3 md:py-1.5 text-xs gap-1 rounded-lg [&[data-state=active]:not(:focus-visible)]:ring-1 [&[data-state=active]:not(:focus-visible)]:ring-border/60"
          : "px-3 sm:px-6 md:py-2.5 text-xs sm:text-sm [&[data-state=active]:not(:focus-visible)]:ring-1 [&[data-state=active]:not(:focus-visible)]:ring-gray-200 dark:[&[data-state=active]:not(:focus-visible)]:ring-border",
        "flex-none",
        // Inset rings on a phone and touch: with no vertical padding an outer
        // ring would be clipped.
        "max-md:ring-inset touch:ring-inset",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </TabsPrimitive.Trigger>
  );
});
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

interface TabsContentProps extends React.ComponentPropsWithoutRef<
  typeof TabsPrimitive.Content
> {
  /**
   * Stack all panels in one grid cell (needs a `TabsPanels` parent) so the sheet
   * keeps the tallest panel's height instead of jumping. Hidden panels are
   * `invisible`, out of the tab order and accessibility tree.
   */
  stacked?: boolean;
}

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  TabsContentProps
>(({ className, stacked, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    forceMount={stacked ? true : undefined}
    className={cn(
      "mt-2 min-w-0 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      // `block` outranks the `hidden` attribute Radix puts on a force-mounted
      // inactive panel; `invisible` is what actually hides it.
      stacked &&
        "col-start-1 row-start-1 data-[state=inactive]:block data-[state=inactive]:invisible",
      className,
    )}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

/** The grid that `TabsContent stacked` panels share. */
const TabsPanels = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid min-w-0", className)} {...props} />
);

export { Tabs, TabsList, TabsTrigger, TabsContent, TabsPanels };
