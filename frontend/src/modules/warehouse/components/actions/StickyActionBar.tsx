import { useEffect, useRef, type ReactNode } from "react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";

/**
 * The bar a one-screen action ends in, pinned to the bottom so its buttons
 * stay in reach under a long page: above the module's own bar on a phone.
 */
export function StickyActionBar({
  pinnedOnPhone = true,
  className,
  children,
}: {
  pinnedOnPhone?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const barRef = useRef<HTMLDivElement>(null);

  // The bar floats over the page, so a field the browser scrolls into view
  // would land beneath it unless the scroll padding knows its height. Publish
  // the box plus the half-rem gap it keeps above the bar below it; the shell's
  // scroll padding reads this on the root element. On a wide screen the same
  // gap sits above the bottom edge.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty(
        "--sticky-action-clearance",
        `${Math.ceil(bar.getBoundingClientRect().height) + 8}px`,
      );
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--sticky-action-clearance");
    };
  }, []);

  return (
    <Card
      ref={barRef}
      className={cn(
        "sticky bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px)+0.5rem)] z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-3 p-4 shadow-lg md:bottom-2",
        !pinnedOnPhone && "max-md:static",
        className,
      )}
    >
      {children}
    </Card>
  );
}
