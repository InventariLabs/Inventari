import type { TFunction } from "i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";
import { weight } from "@/modules/maker/lib/weight";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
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
  // The figure a run plans at, on the three places its quantity keeps: the
  // same one the cost tab, the new-batch sheet and a run show.
  const qty = formatQuantityLocalized(
    t,
    plannedYieldQty(recipe.batch_yield_qty),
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
