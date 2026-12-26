/**
 * Unit costs and unit prices as text, and the figures they print.
 *
 * Kept apart from `formatters.ts`: the public order page loads that module, and
 * this rounding is not part of its page.
 */
import i18next from "i18next";
import { roundHalfUp } from "@/utils/money";
import { currencyPlaces, formatMoney } from "@/utils/formatters";

/** The currency's own places, falling back to two for an unknown code. */
function ownPlaces(
  currency: string | null | undefined,
  resolvedLocale: string,
): number {
  let own = 2;
  try {
    if (currency) own = currencyPlaces(currency, resolvedLocale);
  } catch {
    // An unknown currency falls back to two places, as formatMoney does.
  }
  return own;
}

/**
 * The places a unit rate prints. A price below one unit keeps its fraction;
 * a cost below one minor unit keeps it too, so it never reads as free.
 */
function unitRatePlaces(n: number, own: number, cost: boolean): number {
  const tiny = cost
    ? n !== 0 && Math.abs(n) < Math.pow(10, -own)
    : Math.abs(n) < 1;
  return tiny ? Math.max(own, 6) : own;
}

function unitRate(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale: string | undefined,
  cost: boolean,
): string {
  if (amount == null || amount === "") return "\u2014";
  const n = typeof amount === "string" ? parseFloat(amount) : amount;
  if (!Number.isFinite(n)) return "\u2014";
  const resolvedLocale = locale ?? i18next.language ?? "en";
  const own = ownPlaces(currency, resolvedLocale);
  const places = unitRatePlaces(n, own, cost);
  // Without a currency, the number and a question mark, as formatMoney does.
  if (!currency)
    return `${new Intl.NumberFormat(resolvedLocale, {
      minimumFractionDigits: cost ? own : Math.min(own, 2),
      maximumFractionDigits: places,
    }).format(n)}\u00a0?`;
  try {
    return new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency,
      currencyDisplay: "symbol",
      minimumFractionDigits: own,
      maximumFractionDigits: places,
    }).format(n);
  } catch {
    return formatMoney(n, currency, resolvedLocale);
  }
}

function roundedUnitRate(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale: string | undefined,
  cost: boolean,
): number | null {
  if (amount == null || amount === "") return null;
  const n = typeof amount === "string" ? parseFloat(amount) : amount;
  if (!Number.isFinite(n)) return null;
  const resolvedLocale = locale ?? i18next.language ?? "en";
  return roundHalfUp(
    n,
    unitRatePlaces(n, ownPlaces(currency, resolvedLocale), cost),
  );
}

/**
 * The cost of making one unit (a piece, a kilogram, a gram) as money.
 *
 * From the currency's smallest coin up it prints at the currency's own places:
 * 0.930983 a piece is 0.93 zł. Below that coin (0.0075 a gram) it keeps up to
 * the six places a stored rate has; two would turn it into 0.01 or 0.00.
 */
export function formatUnitCost(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): string {
  return unitRate(amount, currency, locale, true);
}

/**
 * The number `formatUnitPrice` prints, for arithmetic shown beside it: the price
 * and the margin next to it must add up.
 */
export function roundUnitPrice(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): number | null {
  return roundedUnitRate(amount, currency, locale, false);
}

/** The number `formatUnitCost` prints, for arithmetic shown beside it. */
export function roundUnitCost(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): number | null {
  return roundedUnitRate(amount, currency, locale, true);
}

/**
 * The margin or saving per unit, from the figures the page prints: the raw cost
 * subtracted from a rounded price would be a grosz apart (0.125 − 0.93 is
 * −0.805, where the raw numbers round to −0.81). A result below the currency's
 * smallest coin is a rate of its own and stays unrounded.
 */
export function unitResult(
  referencePrice: number,
  unitCost: number,
  currency: string | null | undefined,
  locale?: string,
): number {
  const resolvedLocale = locale ?? i18next.language ?? "en";
  const raw = referencePrice - unitCost;
  const own = ownPlaces(currency, resolvedLocale);
  if (raw !== 0 && Math.abs(raw) < Math.pow(10, -own)) return raw;
  const shownPrice =
    roundUnitPrice(referencePrice, currency, resolvedLocale) ?? referencePrice;
  const shownCost =
    roundUnitCost(unitCost, currency, resolvedLocale) ?? unitCost;
  return shownPrice - shownCost;
}
