import { useTranslation } from "react-i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";
import type { BomLine } from "@/modules/maker/types/maker";

/** Grams in one of each weight unit a recipe line is commonly written in. */
const GRAMS: Record<string, number> = {
  mg: 0.001,
  g: 1,
  kg: 1000,
  oz: 28.3495,
  lb: 453.592,
};

/**
 * The class a recipe line stands for — any product of that class fills it at
 * the run — or, for a line beside classes, how much of it goes on one
 * kilogram of the meat the classes add up to: the figure a cook seasons by.
 */
export function LineClassNote({
  line,
  lines,
}: {
  line: BomLine;
  lines: BomLine[];
}) {
  const { t } = useTranslation("maker");
  if (line.group_name) {
    return (
      <span
        className="shrink-0 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-700 dark:bg-accent-900/30 dark:text-accent-300"
        data-testid="maker-line-class"
      >
        {line.group_name}
      </span>
    );
  }
  const classes = lines.filter((each) => each.group_name);
  if (classes.length === 0) return null;
  let meatKg = 0;
  for (const each of classes) {
    const grams = GRAMS[each.unit];
    if (grams === undefined) return null;
    meatKg += (Number(each.qty_per_batch) * grams) / 1000;
  }
  if (!(meatKg > 0)) return null;
  const perKg = readableQty(
    String(Number((Number(line.qty_per_batch) / meatKg).toFixed(4))),
    line.unit,
  );
  return (
    <span className="shrink-0 text-xs text-on-muted">
      {t("composition.perKgOfMeat", {
        qty: formatQuantityLocalized(t, perKg.qty, perKg.symbol),
      })}
    </span>
  );
}
