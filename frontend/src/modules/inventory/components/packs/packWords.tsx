import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/Badge";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import type { Item } from "@/types";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import { daysUntil, formatDate, getExpiryState } from "@/utils/helpers";

/** A pack's amount, as the reader's language writes it. */
export function usePackAmount() {
  const { t } = useTranslation("items");
  return (pack: Item) =>
    formatQuantityLocalized(
      t,
      pack.quantity,
      pack.uom?.symbol,
      pack.uom?.rounding,
    );
}

const DATE_TONE = {
  expired: "text-on-danger",
  expiring: "text-on-warning",
  ok: "text-on",
} as const;

/** "until 30.12.2026" in the colour of how near it is, and the pack to eat. */
export function PackDate({
  pack,
  eatFirst,
  wording = "until",
}: {
  pack: Item;
  eatFirst: boolean;
  wording?: "until" | "validUntil";
}) {
  const { t } = useTranslation("items");
  const date = effectiveExpiry(pack);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {date ? (
        <span
          className={cn("text-sm", DATE_TONE[getExpiryState(date)])}
          data-testid="item-expiry"
          data-expiry-state={getExpiryState(date)}
        >
          {wording === "validUntil"
            ? t("packs.validUntil", { date: formatDate(date, t) })
            : t("packs.until", { date: formatDate(date, t) })}
        </span>
      ) : (
        <span className="text-sm text-on-muted">{t("packs.noDate")}</span>
      )}
      {eatFirst && (
        <Badge variant="warning" className="px-1.5 py-0">
          {t("packs.eatFirst")}
        </Badge>
      )}
    </span>
  );
}

/** How long a pack has, in days; nothing for an undated one. */
export function useDaysLeft() {
  const { t } = useTranslation("items");
  return (pack: Item): string | null => {
    const date = effectiveExpiry(pack);
    const days = date ? daysUntil(date) : null;
    if (days === null) return null;
    if (days === 0) return t("packs.today");
    return days > 0
      ? t("packs.inDays", { count: days })
      : t("packs.pastDays", { count: -days });
  };
}
