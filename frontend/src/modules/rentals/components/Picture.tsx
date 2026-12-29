import { Package } from "lucide-react";

import { cn } from "@/module-sdk";

/** A thing's photo, or the placeholder where it has none. */
export function Picture({
  url,
  small = false,
}: {
  url?: string | null;
  small?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-raised",
        small ? "h-7 w-7" : "h-10 w-10 md:h-12 md:w-12",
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
