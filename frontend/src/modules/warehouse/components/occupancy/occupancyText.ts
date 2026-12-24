import type { useTranslation } from "react-i18next";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import {
  onlyProduct,
  type OccupancyEntry,
  type OccupancyNode,
} from "./occupancyModel";

export type Translate = ReturnType<typeof useTranslation>["t"];

/**
 * What stands on the location itself. An empty one says so where its fill is
 * shown, so there is nothing to repeat here.
 */
export function ownContents(cell: OccupancyNode["cell"], t: Translate): string {
  if (!cell || cell.products === 0) return "";
  const only = onlyProduct(cell);
  if (only) {
    return `${formatQuantityLocalized(t, only.quantity, only.product_unit_symbol)} · ${only.product_template_name ?? ""}`;
  }
  return t("warehouse:occupancy.products", { count: cell.products });
}

/** The locations inside one, counted, and how many of them need a look. */
export function insideText(
  summary: NonNullable<OccupancyNode["summary"]>,
  t: Translate,
  { withLimit }: { withLimit: boolean },
): string {
  const parts = [
    t("warehouse:occupancy.summary.locations", { count: summary.shelves }),
  ];
  if (withLimit) {
    parts.push(
      t("warehouse:occupancy.summary.withLimit", { count: summary.with_limit }),
    );
  }
  if (summary.full > 0) {
    parts.push(t("warehouse:occupancy.summary.full", { count: summary.full }));
  }
  if (summary.over > 0) {
    parts.push(t("warehouse:occupancy.summary.over", { count: summary.over }));
  }
  if (summary.empty > 0) {
    parts.push(
      t("warehouse:occupancy.summary.empty", { count: summary.empty }),
    );
  }
  return parts.join(" · ");
}

/** A product's quantity on a shelf, against its limit where it has one. */
export function entryQuantity(entry: OccupancyEntry, t: Translate): string {
  return entry.max_quantity === null
    ? formatQuantityLocalized(t, entry.quantity, entry.product_unit_symbol)
    : t("warehouse:occupancy.quantityOfLimit", {
        quantity: formatQuantityLocale(entry.quantity),
        limit: formatQuantityLocale(entry.max_quantity),
        unit: unitLabel(t, entry.product_unit_symbol),
      });
}

/** The products a shelf lists: those standing there and those with a limit. */
export function listedEntries(entries: OccupancyEntry[]): OccupancyEntry[] {
  return entries.filter(
    (entry) => Number(entry.quantity) > 0 || entry.share !== null,
  );
}
