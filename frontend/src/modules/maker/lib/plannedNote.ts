import type { TFunction } from "i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** What the run set out to make, beside what it made. */
export function plannedNote(
  t: TFunction<"maker">,
  order: ProductionOrder,
): string {
  const qty = formatQuantityLocalized(
    t,
    order.planned_qty,
    order.output_uom_symbol,
  );
  return order.planned_is_estimate
    ? t("maker:fromIngredients.estimateSuffix", { qty })
    : t("maker:detail.card.plannedSuffix", { qty });
}
