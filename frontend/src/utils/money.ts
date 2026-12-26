/**
 * Line money, computed the way `app/core/money.py` computes what is stored.
 *
 * - **Round each line, then add.** A line's net is rounded to money, its tax is
 *   a percentage of that rounded net, and a total is the sum of the printed
 *   lines. Rounding only the total gives a different answer.
 * - **Half away from zero.** `toFixed` rounds the binary float: 2.675 is stored
 *   a hair under the half and goes down to "2.67", where the backend stores
 *   2.68.
 */

/** Round half away from zero, on the decimal the digits spell. */
export function roundHalfUp(value: number, places = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** places;
  // The epsilon corrects for the binary representation falling a hair under a
  // half.
  const scaled = value * factor;
  const nudged =
    scaled + (scaled >= 0 ? 1 : -1) * Number.EPSILON * Math.abs(scaled);
  return (Math.sign(nudged) * Math.round(Math.abs(nudged))) / factor;
}

export interface LineAmounts {
  net: number;
  tax: number;
  gross: number;
}

/** What one priced line is worth: before tax, the tax, and together. */
export function lineAmounts(
  quantity: number | string | null | undefined,
  unitPrice: number | string | null | undefined,
  taxRatePct: number | string | null | undefined,
): LineAmounts {
  const qty = Number(quantity) || 0;
  const price = Number(unitPrice) || 0;
  const rate = Number(taxRatePct) || 0;
  const net = roundHalfUp(qty * price);
  const tax = roundHalfUp((net * rate) / 100);
  return { net, tax, gross: net + tax };
}

/** The same three figures, summed over a set of lines. */
export function totalAmounts(
  lines: Array<{
    quantity: number | string | null | undefined;
    unit_price: number | string | null | undefined;
    tax_rate: number | string | null | undefined;
  }>,
): LineAmounts {
  let net = 0;
  let tax = 0;
  for (const line of lines) {
    const amounts = lineAmounts(line.quantity, line.unit_price, line.tax_rate);
    net += amounts.net;
    tax += amounts.tax;
  }
  net = roundHalfUp(net);
  tax = roundHalfUp(tax);
  return { net, tax, gross: net + tax };
}

export interface RateAmounts extends LineAmounts {
  rate: number;
}

/**
 * Net and tax summed per tax rate, highest rate first — `amounts_by_rate`
 * in `app/core/money.py`. A line without a rate or a net belongs to no rate.
 */
export function amountsByRate(
  lines: Array<{
    tax_rate: number | string | null | undefined;
    line_value: number | string | null | undefined;
    line_tax: number | string | null | undefined;
  }>,
): RateAmounts[] {
  const sums = new Map<number, { net: number; tax: number }>();
  for (const line of lines) {
    if (line.tax_rate == null || line.tax_rate === "") continue;
    if (line.line_value == null || line.line_value === "") continue;
    const rate = roundHalfUp(Number(line.tax_rate));
    const prior = sums.get(rate) ?? { net: 0, tax: 0 };
    sums.set(rate, {
      net: prior.net + Number(line.line_value),
      tax: prior.tax + (Number(line.line_tax) || 0),
    });
  }
  return [...sums.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rate, sum]) => {
      const net = roundHalfUp(sum.net);
      const tax = roundHalfUp(sum.tax);
      return { rate, net, tax, gross: roundHalfUp(net + tax) };
    });
}
