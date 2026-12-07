import { roundHalfUp } from "@/module-sdk";

/**
 * A batch's yield as a run plans it.
 *
 * A recipe keeps its yield to four places, while a run's quantity column
 * keeps three. A run of one batch is therefore what the recipe gives on
 * that step, and every screen that quotes it — the recipe header, its cost
 * tab, the new-batch sheet and the run itself — shows this one figure
 * instead of a different rounding of the stored number.
 */
export function plannedYieldQty(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const rounded = roundHalfUp(n, 3);
  // Too small to survive three places keeps the digits it has: zero would
  // say the batch makes nothing.
  if (rounded === 0 && n !== 0) return String(n);
  return String(rounded);
}
