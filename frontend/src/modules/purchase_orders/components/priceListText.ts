import type { TFunction } from "i18next";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatDate, formatQuantityValue } from "@/utils/formatters";
import type { PartnerPricelist } from "../api/pricelist";

/** When a price applies: from its first day to its last, or with no end. */
export function validityText(t: TFunction, entry: PartnerPricelist): string {
  const until = entry.valid_to
    ? formatDate(entry.valid_to)
    : t("purchase_orders:pricelist.openEnded");
  return `${formatDate(entry.valid_from)} → ${until}`;
}

/** How much has to be ordered for the price to apply. */
export function minQuantityText(t: TFunction, entry: PartnerPricelist): string {
  if (entry.min_quantity == null)
    return t("purchase_orders:pricelist.anyQuantity");
  return t("purchase_orders:pricelist.fromQuantity", {
    quantity: formatQuantityValue(entry.min_quantity),
    unit: unitLabel(t, entry.uom_symbol),
  }).trim();
}
