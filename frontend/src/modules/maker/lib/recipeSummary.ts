import type { TFunction } from "i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";
import { weight } from "@/modules/maker/lib/weight";
import type { MakerRecipe } from "@/modules/maker/types/maker";

/**
 * The recipe in one line, under its title: what goes in by weight, about how
 * much comes out and the loss on the way — or, where nothing weighs it, what
 * one batch makes.
 */
export function recipeSummary(
  t: TFunction<"maker">,
  recipe: MakerRecipe,
): string {
  const exact = recipe.batch_yield_qty;
  // Two places, as a scale reads; a yield too small for them keeps its own.
  const rounded = formatDecimalQty(exact, 2);
  const qty = formatQuantityLocalized(
    t,
    Number(rounded) > 0 ? rounded : exact,
    recipe.batch_yield_uom_symbol,
  );
  const loss = recipe.expected_loss_pct ?? recipe.implied_loss_pct;
  if (recipe.batch_weight_g == null || loss == null) {
    return t("maker:detail.makesPerBatch", { qty });
  }
  const makes = t("maker:detail.makesFromWeight", {
    weight: weight(t, recipe.batch_weight_g),
    qty,
  });
  if (!(Number(loss) > 0)) return makes;
  const percent = formatQuantityValue(formatDecimalQty(loss, 1));
  return `${makes} · ${t("maker:detail.lossShort", { percent })}`;
}
