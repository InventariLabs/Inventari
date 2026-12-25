import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import type { TranslateFn } from "@/types/i18n";
import { toAmount } from "@/utils/formatters";

/** A quantity of a row's own unit, as its other figures write it. */
function inUnit(
  t: TranslateFn,
  line: StockTakeItem,
  quantity: string | number | null | undefined,
): string {
  return formatQuantityLocalized(
    t,
    quantity,
    line.uom_symbol?.trim() || null,
    line.uom_rounding,
  );
}

/**
 * What a row says about its goods that are rightly not on the shelf: who has
 * an asset, what was picked and what an answer about held goods came to.
 */
export function awayLines(t: TranslateFn, line: StockTakeItem): string[] {
  const away = line.away;
  if (!away) return [];
  if (away.out_with) {
    return [t("stock_takes:away.outWith", { name: away.out_with })];
  }
  const amounts = (
    quantity: string | number,
    documents: string[] | undefined,
  ) => ({
    quantity: inUnit(t, line, quantity),
    documents: (documents ?? []).join(", "),
  });
  const lines: string[] = [];
  const heldAdded = toAmount(away.held_added) ?? 0;
  const pickedAdded = (toAmount(line.away_quantity) ?? 0) - heldAdded;
  if (pickedAdded > 0) {
    lines.push(
      t("stock_takes:away.pickedAdded", amounts(pickedAdded, away.picked_for)),
    );
  } else if (
    line.counted_quantity == null &&
    (toAmount(away.picked_quantity) ?? 0) > 0
  ) {
    lines.push(
      t(
        "stock_takes:away.picked",
        amounts(away.picked_quantity!, away.picked_for),
      ),
    );
  }
  if (heldAdded > 0) {
    lines.push(
      t("stock_takes:away.heldAdded", amounts(heldAdded, away.held_for)),
    );
  } else if (away.held_counted && (toAmount(away.held_quantity) ?? 0) > 0) {
    lines.push(
      t(
        "stock_takes:away.heldCounted",
        amounts(away.held_quantity!, away.held_for),
      ),
    );
  }
  return lines;
}

/** The question about held goods a short count waits on, or null. */
export function heldQuestion(
  t: TranslateFn,
  line: StockTakeItem,
): string | null {
  const away = line.away;
  if (!away || (toAmount(away.ask_quantity) ?? 0) <= 0) return null;
  return t("stock_takes:away.question", {
    quantity: inUnit(t, line, away.ask_quantity),
    documents: (away.ask_for ?? []).join(", "),
  });
}
