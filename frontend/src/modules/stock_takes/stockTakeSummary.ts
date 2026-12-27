import type { StockTakeSummary } from "@/modules/stock_takes/types/stock-takes";

/** The rows a count waits for: an asset that is out is not one of them. */
export function rowsToCount(stockTake: StockTakeSummary): number {
  return stockTake.items_count - (stockTake.out_items_count ?? 0);
}

// Older API responses may omit progress_percent.
export function progressPercentOf(stockTake: StockTakeSummary): number {
  if (stockTake.progress_percent != null) return stockTake.progress_percent;
  if (rowsToCount(stockTake) > 0) {
    return (stockTake.counted_items_count / rowsToCount(stockTake)) * 100;
  }
  return 0;
}

/** The count screen while counting remains, else the report; shared by title and button. */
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
