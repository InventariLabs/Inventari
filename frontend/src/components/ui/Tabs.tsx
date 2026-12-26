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
   * Whether this root mounts a `TabsContent` for its tabs. A bar that filters
   * a list or switches a view rendered outside the root has no panel to
   * name, and Radix stamps `aria-controls` on every trigger regardless — so
   * the selected tab pointed at an id nothing on the page carries. Pass
   * `false` and the triggers name no panel.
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
   * The bar scrolls its own tabs sideways rather than pushing them off the
   * screen, with an arrow at the end that hides some. On by default; a column
   * of tabs never does.
   */
  scrollable?: boolean;
  /**
   * From `md:` up, tabs that do not fit one line break onto the next, so every
   * label is read whole. Below `md:` the bar is one line and scrolls like any
   * other: a phone cannot spare the list under it a second or third row.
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
        // The bar is as tall as the tabs it holds, plus its own padding, at
        // every width. Pinning it to 40px above `md:` would leave 28px between
        // the paddings — the height of a `size="sm"` tab exactly, and 12px short of
        // a default one. An oversized tab overfills the padding it sits inside, and
        // the ring that marks it active is drawn outside its box, where the
        // scrollport clipped its top and bottom away.
        //
        // Nothing about a `size="sm"` bar moves: 28px of tab plus 12px of
        // padding is the 40px it always was.
        // On a phone and under a finger the strip is the height of its
        // tabs, matching the buttons beside it; the vertical inset belongs to
        // the compact tabs of a mouse. With no inset the tabs draw their active
        // and focus rings inside, so the scrollport has nothing to clip.
        "inline-flex h-auto items-center rounded-xl bg-surface-raised/50 px-1.5 py-0 md:py-1.5 touch:py-0 text-on-secondary",
        // `safe center` is `center` until the row overflows and `start` after —
        // a plain `justify-center` in a scroll container puts the first tab at
        // negative scroll offset, where no gesture can reach it. Wrapped rows
        // start at the left edge like a list, so each line begins under the
        // first.
        wrap ? "justify-start" : "[justify-content:safe_center]",
        // The bar is `inline-flex` with `whitespace-nowrap` tabs, so past four
        // or five of them it simply runs off a phone and takes the page with it
        // sideways. Ten call sites answered that four different ways or not at
        // all, so the bar answers it: it stops at the width it is given and
        // scrolls inside, or from `md:` wraps when the caller asks.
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
              // Room for the rings a tab draws outside its box from `md:` up,
              // and on a phone for the reach of their targets, taken back so
              // the bar keeps its size.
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
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2",
        "disabled:pointer-events-none disabled:opacity-50",
        // The raised card background and the ring carry "active"; the label stays
        // on the neutral text token. `primary-600` was a brand colour on a
        // surface — 4.0:1 in dark mode, and whatever a product profile repaints
        // the ramp with after that.
        "data-[state=active]:bg-surface-card data-[state=active]:text-on data-[state=active]:font-semibold data-[state=active]:shadow-sm",
        "data-[state=inactive]:text-on-secondary data-[state=inactive]:hover:text-on data-[state=inactive]:hover:bg-surface-card/50",
        // A short label like "All" is narrower than a thumb, so the width has a
        // floor of its own. The compact tab above `md:` is for a mouse.
        "hit-y h-control-sm min-w-touch md:h-auto md:min-w-0 max-md:[&>svg]:size-3.5",
        size === "sm"
          ? "px-3 md:py-1.5 text-xs gap-1 rounded-lg data-[state=active]:ring-1 data-[state=active]:ring-border/60"
          : "px-3 sm:px-6 md:py-2.5 text-xs sm:text-sm data-[state=active]:ring-1 data-[state=active]:ring-gray-200 dark:data-[state=active]:ring-border",
        "flex-none",
        // On a phone the strip has no vertical padding, so the tab
        // fills the scrollport from edge to edge; an outer ring would be clipped
        // at the top and bottom. Inset rings stay inside the tab's own box.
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
   * Lay the panel over its siblings in one grid cell instead of swapping it
   * for them. Every panel stays mounted and only the selected one is visible,
   * so the cell is as tall as the tallest panel and the sheet around the tabs
   * stops changing height — and jumping on screen — with every tab. Needs a
   * `TabsPanels` parent. The hidden panels are `invisible`, so they leave the
   * tab order and the accessibility tree the way an unmounted panel would.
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
      "mt-2 min-w-0 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2",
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
