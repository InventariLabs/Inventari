import type { TranslateFn } from "@/types/i18n";

/**
 * The order a product's stock leaves in, said in words. A missing value reads
 * as FIFO, as the stock engine reads it; a strategy nobody has words for is
 * shown as stored.
 */
export function removalStrategyLabel(
  t: TranslateFn,
  strategy: string | null | undefined,
): string {
  switch (strategy || "FIFO") {
    case "FIFO":
      return t("items:removalStrategy.fifoValue");
    case "FEFO":
      return t("items:removalStrategy.fefoValue");
    default:
      return String(strategy);
  }
}
