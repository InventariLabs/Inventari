import { Package } from "lucide-react";

import { cn } from "@/module-sdk";

/** The photo of a thing, or the usual placeholder where it has none. */
export function Picture({
  url,
  small = false,
  className,
}: {
  url?: string | null;
  small?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-raised",
        small ? "h-7 w-7" : "h-10 w-10 md:h-12 md:w-12",
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : (
        <Package size={small ? 16 : 20} className="text-on-muted" />
      )}
    </div>
  );
}
