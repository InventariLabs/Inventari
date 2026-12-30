/**
 * What may be typed in a counting box and what it means. Mirrors the server's
 * `validate_quantity_precision_async` (the UoM's `rounding`) so it is asked
 * before saving. The box holds text: a number field would blank the dot of a
 * half-typed "2.1".
 */

import {
  decimalForInput,
  stepText,
  toAmount,
  typedDecimal,
} from "@/utils/formatters";

/**
 * As the box shows it: "2.100" reads "2.1" ("2,1" with a decimal comma). Every
 * route into the box uses this, so no padding or float noise.
 */
export function countedText(value: string | number | null | undefined): string {
  return decimalForInput(value, 3);
}

/** A count as the API reads one: digits, with at most one decimal point. */
const COUNT_TEXT = /^\d+(\.\d*)?$/;

/** `null` while the box holds nothing: uncounted and counted as none differ. */
export function countedAmount(text: string | null | undefined): number | null {
  if (text == null) return null;
  const written = typedDecimal(text);
  if (!COUNT_TEXT.test(written)) return null;
  const amount = Number(written);
  return Number.isFinite(amount) ? amount : null;
}

/** Re-exported so the box accepts exactly the places screens print. */
export { decimalsAllowedBy } from "@/utils/formatters";

/**
 * Whether a count sits on the unit's step (no unit: anything).
 * `allowOpenRemainder`: an opened package's fraction below one is allowed; 1.5
 * is still refused, as by the server.
 */
export function fitsUnitStep(
  amount: number,
  rounding: string | number | null | undefined,
  allowOpenRemainder = false,
): boolean {
  const step = toAmount(stepText(rounding));
  if (step === null || step <= 0) return true;
  if (step >= 1) {
    return Number.isInteger(amount) || (allowOpenRemainder && amount < 1);
  }
  // The server's tolerance, a thousandth of the step: float remainders are not
  // exactly 0.
  const remainder = amount % step;
  const tolerance = step / 1000;
  return remainder <= tolerance || step - remainder <= tolerance;
}
