import { lineAmounts } from "@/utils/money";

/**
 * A line's gross subtotal to 2 decimals, or "" if invalid; `taxRate` is a
 * percentage ("23"). Separate so the form modal and line editor do not import
 * each other.
 */

export function computeLineValueWithTax(
  qty: number,
  price: string,
  taxRate: string,
): string {
  const p = parseFloat(price);
  if (!isFinite(p) || p < 0) return "";
  // As the backend: net and tax rounded separately, gross is their sum;
  // multiplying by (1 + rate) differs when the tax lands on a half.
  return lineAmounts(qty, p, taxRate).gross.toFixed(2);
}
