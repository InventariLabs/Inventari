import { roundHalfUp } from "@/module-sdk";

/**
 * A batch's yield as a run plans it. A recipe keeps its yield to four places, a
 * run's quantity column three, so every screen that quotes the yield shows this
 * one figure.
 */
export function plannedYieldQty(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const rounded = roundHalfUp(n, 3);
  // A yield too small for three places keeps its digits: zero would say the
  // batch makes nothing.
  if (rounded === 0 && n !== 0) return String(n);
  return String(rounded);
}
