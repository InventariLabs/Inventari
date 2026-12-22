import type { TFunction } from "i18next";
import type { StockQuantRow } from "@/lib/api/stockQuants";
import { formatDate } from "@/utils/formatters";

/** The line under a shelf row's date, which may speak for only part of it. */
export function rowDateText(t: TFunction, row: StockQuantRow): string | null {
  if (!row.expiry_date) return null;
  const date = formatDate(row.expiry_date);
  return row.expiry_date_varies
    ? t("inventory:stock.expiresEarliest", { date })
    : t("inventory:stock.expires", { date });
}
