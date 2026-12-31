import { isOut } from "@/modules/stock_takes/countField";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import type { StockTake } from "@/modules/stock_takes/types/stock-takes";
import type { Item } from "@/types";

/** The figures over the list. */
export function countTotals(
  stockTake: StockTake | undefined,
  rows: {
    countedQuantities: Record<string, string>;
    allItemIds: string[];
    listedItemIds: Set<string>;
    /** The products in the counted place and below. */
    locationItems: Item[];
  },
) {
  const lines = stockTake?.items ?? [];
  // Saved rows only, the server's `counted_items_count`: a typed number is lost
  // on leaving.
  const countedCount = lines.filter(
    (line) => line.counted_quantity != null,
  ).length;
  const rowCount = stockTake?.items_count || 0;
  // An asset that is out is not waiting to be counted.
  const totalCount =
    rowCount -
    lines.filter((line) => isOut(line) && line.counted_quantity == null).length;
  return {
    countedCount,
    rowCount,
    totalCount,
    progress: totalCount > 0 ? (countedCount / totalCount) * 100 : 0,
    // Surpluses count what is typed: saved ones join the rows above.
    surplusCount: rows.allItemIds.filter(
      (itemId) =>
        !rows.listedItemIds.has(itemId) &&
        countedAmount(rows.countedQuantities[itemId]) !== null,
    ).length,
    // The same number the server publishes as `discrepancies_count`.
    discrepanciesCount: lines.filter((line) => line.is_discrepancy === 1)
      .length,
    // In the place or below but not in the snapshot.
    outsideItems: rows.locationItems.filter(
      (item) => !rows.listedItemIds.has(item.id),
    ),
  };
}
