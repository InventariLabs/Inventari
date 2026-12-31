import type { TFunction } from "i18next";
import { roundHalfUp } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";

/**
 * A closed run's consumption is recorded on the line at numeric(12,4) and in
 * the moves ledger at numeric(12,3). Both are read on one page, so a line reads
 * at the ledger's scale, or one event would show two numbers.
 */
export const CONSUMPTION_ROUNDING = "0.001";

/** An ingredient's amount, a small one in the finer unit (18 g, not 0.018 kg). */
export function readableAmount(
  t: TFunction<"maker">,
  qty: string | number | null | undefined,
  unit: string,
  rounding?: string,
): string {
  // Rounded in the unit it is kept in before it turns into the finer one, so
  // 0.9583 kg reads as the 958 g its stock movement says. An amount too small
  // for the movement's scale keeps its own figure.
  const atScale = rounding ? roundHalfUp(Number(qty), 3) : 0;
  const shown = readableQty(atScale || qty, unit);
  return formatQuantityLocalized(
    t,
    shown.qty,
    shown.symbol,
    shown.finer ? undefined : rounding,
  );
}
