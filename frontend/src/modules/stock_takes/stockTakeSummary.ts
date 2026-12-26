import type { StockTakeSummary } from "@/modules/stock_takes/types/stock-takes";

/** The rows a count waits for: an asset that is out is not one of them. */
export function rowsToCount(stockTake: StockTakeSummary): number {
  return stockTake.items_count - (stockTake.out_items_count ?? 0);
}

// older API responses may omit progress_percent — the counts are
// already in the payload, so compute the percentage locally instead of
// silently showing 0 %.
export function progressPercentOf(stockTake: StockTakeSummary): number {
  if (stockTake.progress_percent != null) return stockTake.progress_percent;
  if (rowsToCount(stockTake) > 0) {
    return (stockTake.counted_items_count / rowsToCount(stockTake)) * 100;
  }
  return 0;
}

/**
 * Where a row leads: the count screen while there is counting left to do,
 * the report once there is not. One export function so the card's title and its
 * status button can never point at different places.
 */
export function destinationOf(stockTake: StockTakeSummary): string {
  const base = `/inventory/stock-takes/${stockTake.id}`;
  return stockTake.status === "completed"
    ? `${base}/report`
    : `${base}/counting`;
}

export function statusTone(
  status: StockTakeSummary["status"],
): "success" | "info" | "secondary" {
  if (status === "completed") return "success";
  return status === "in_progress" ? "info" : "secondary";
}
