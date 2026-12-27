import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { readModuleTint, type ModuleTint } from "@/lib/moduleTint";
import { cn } from "@/lib/utils";

const SIZES = {
  /** A start screen tile below `md`. */
  tilePhone: "h-12 w-12 rounded-[14px] [&>svg]:h-[22px] [&>svg]:w-[22px]",
  /** A start screen tile from `md` up. */
  tile: "h-14 w-14 rounded-2xl [&>svg]:h-7 [&>svg]:w-7",
  /** A card of the module store. */
  card: "h-11 w-11 rounded-xl [&>svg]:h-[22px] [&>svg]:w-[22px]",
  /** A row of the module store on a phone. */
  row: "h-9 w-9 rounded-xl [&>svg]:h-[22px] [&>svg]:w-[22px]",
  /** A result of the search. */
  result: "h-7 w-7 rounded-lg [&>svg]:h-[15px] [&>svg]:w-[15px]",
} as const;

interface ModuleIconProps {
  /** The background class of the module's manifest (`launcher.color`). */
  color?: string;
  size: keyof typeof SIZES;
  className?: string;
  /** The icon alone; its size and colour come from the square. */
  children: ReactNode;
}

/** A module's icon on a tint of the module's colour (UI_GUIDELINES §6). */
export function ModuleIcon({
  color,
  size,
  className,
  children,
}: ModuleIconProps) {
  const probe = useRef<HTMLSpanElement>(null);
  const [tint, setTint] = useState<ModuleTint | null>(null);

  useLayoutEffect(() => {
    const read = () => {
      if (probe.current) setTint(readModuleTint(probe.current));
    };
    read();
    // The theme is a class on `<html>` and a profile's palette its inline style.
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer.disconnect();
  }, [color]);

  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center bg-surface-raised text-on-secondary",
        SIZES[size],
        className,
      )}
      style={tint ?? undefined}
    >
      <span ref={probe} className={cn("hidden", color)} />
      {children}
    </div>
  );
}
