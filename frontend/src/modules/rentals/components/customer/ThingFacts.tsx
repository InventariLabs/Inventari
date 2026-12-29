import { useTranslation } from "react-i18next";
import { Image as ImageIcon } from "lucide-react";

import { cn } from "@/module-public-sdk";

import type { Thing } from "../../lib/customerPage";

/** The thing's picture, or an empty frame where it has none. */
export function ThingPicture({
  url,
  className,
}: {
  url: string | null | undefined;
  className: string;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-raised text-on-muted",
        className,
      )}
    >
      {url ? (
        // No alternative text: the name beside it says what it is.
        <img src={url} alt="" className="h-full w-full object-contain" />
      ) : (
        <ImageIcon size={20} aria-hidden />
      )}
    </span>
  );
}

/** How many are free today, or when one is back. */
export function Availability({ thing }: { thing: Thing }) {
  const { t, i18n } = useTranslation("rentals");
  if (thing.free_today > 0) {
    return (
      <p className="m-0 text-sm text-on-success">
        {t("catalogue.free", { free: thing.free_today, count: thing.units })}
      </p>
    );
  }
  return (
    <p className="m-0 text-sm text-on-warning">
      {thing.back_on
        ? t("catalogue.lentBack", {
            day: new Intl.DateTimeFormat(i18n.language, {
              day: "numeric",
              month: "numeric",
              timeZone: "UTC",
            }).format(new Date(`${thing.back_on}T00:00:00Z`)),
          })
        : t("catalogue.lent")}
    </p>
  );
}
