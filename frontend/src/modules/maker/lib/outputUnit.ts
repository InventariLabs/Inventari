import { getUomCategoryName } from "@/modules/shared/hooks/useUoms";
import { runBatches } from "@/modules/maker/lib/runBatches";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import type { UomCategory } from "@/types";

/** The printing module's limit of batch labels. */
const MAX_LABELS = 200;

/** One label per unit made: a run of twelve jars prints twelve. The sheet asks
 * for copies of every batch, so a run in several batches starts from its units
 * spread over them. An output measured by weight or volume has no count of
 * packages, so it starts at one. */
export function labelsForRun(order: ProductionOrder, measured = false): number {
  if (measured) return 1;
  const made = Number(order.actual_qty ?? order.planned_qty);
  if (!Number.isFinite(made) || made <= 0) return 1;
  const batches = Math.max(1, runBatches(order).length);
  return Math.min(MAX_LABELS, Math.max(1, Math.ceil(made / batches)));
}

/** What the output unit measures, found by its symbol because the run carries
 * no unit id. */
export function outputKind(
  categories: UomCategory[] | undefined,
  symbol: string | null | undefined,
): "weight" | "volume" | "count" {
  const unit = (categories ?? [])
    .flatMap((cat) => cat.uoms ?? [])
    .find((u) => u.symbol === symbol);
  const measure = getUomCategoryName(categories, unit?.id);
  if (measure === "Weight") return "weight";
  if (measure === "Volume") return "volume";
  return "count";
}
