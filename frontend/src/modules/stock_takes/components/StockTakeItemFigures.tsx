import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  accountedCount,
  expectedOnPlace,
} from "@/modules/stock_takes/countField";

interface Props {
  stockTakeItem: StockTakeItem;
  savedCount: number | null;
  discrepancy: "missing" | "surplus" | null;
}

/**
 * Expected, counted and difference in the row's unit, so kilograms are not
 * typed as pieces. All via `formatQuantityLocalized`: the unit's precision
 * (`uom_rounding`) and the reader's word for it.
 */
export default function StockTakeItemFigures({
  stockTakeItem,
  savedCount,
  discrepancy,
}: Props) {
  const { t } = useTranslation(["stock_takes", "common"]);
  const unit = stockTakeItem.uom_symbol?.trim() || null;
  const withUnit = (value: number | string | null | undefined) =>
    formatQuantityLocalized(t, value, unit, stockTakeItem.uom_rounding);
  const expectedHere = expectedOnPlace(stockTakeItem);
  const difference =
    savedCount === null
      ? null
      : accountedCount(savedCount, stockTakeItem) - Number(expectedHere);

  return (
    // A narrow card wraps whole figures.
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-sm tabular-nums *:whitespace-nowrap">
      <span className="text-on-secondary">
        {t("item.expected")}: <strong>{withUnit(expectedHere)}</strong>
      </span>
      <ChevronRight size={16} className="text-on-muted" />
      <span
        className={
          discrepancy
            ? "text-on-warning font-medium"
            : "text-on-success font-medium"
        }
      >
        {t("item.counted")}:{" "}
        <strong>{savedCount === null ? "—" : withUnit(savedCount)}</strong>
      </span>
      {discrepancy && difference !== null && (
        // Rounded to the columns' scale: binary float subtraction prints
        // -0.2999999999999998.
        <span className="text-on-warning">
          ({difference > 0 ? "+" : ""}
          {withUnit(difference)})
        </span>
      )}
    </div>
  );
}
