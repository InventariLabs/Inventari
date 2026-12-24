/**
 * Unit costs and unit prices, and the figures they print, for arithmetic
 * shown beside them.
 *
 * Kept apart from `formatters.ts`: the public order page loads that module,
 * and the cost tab's rounding is not part of its page.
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
 * The cost of making one unit — a piece, a kilogram, a gram — as money.
 *
 * A cost of at least the currency's smallest coin is money and prints at the
 * currency's own places: 0.930983 a piece is 0.93 zł, not six digits of a
 * division nobody can pay. Below a grosz (0.0075 a gram) the rate keeps the
 * places that say what it costs, up to the six a stored rate keeps; two
 * places would turn it into 0.01 or 0.00.
 */
export function formatUnitCost(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): string {
  return unitRate(amount, currency, locale, true);
}

/**
 * The numeric value `formatUnitPrice` prints, for arithmetic shown beside it.
 *
 * The price and the margin beside it must add up; rounding one and
 * subtracting the other from the raw number leaves them a grosz apart.
 */
export function roundUnitPrice(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): number | null {
  return roundedUnitRate(amount, currency, locale, false);
}

/**
 * The numeric value `formatUnitCost` prints, for arithmetic shown beside it.
 *
 * On a cost tab the estimated cost and the margin beside it are read
 * together; subtracting the raw cost from a rounded price puts them a grosz
 * apart.
 */
export function roundUnitCost(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): number | null {
  return roundedUnitRate(amount, currency, locale, true);
}

/**
 * The margin or saving per unit, worked out from the figures the page prints.
 *
 * Subtracting the raw cost from a price printed at fewer places puts the two
 * a grosz apart: 0.125 − 0.93 is −0.805, not the −0.81 the raw arithmetic
 * rounds to. A result below the currency's smallest coin is a rate of its own
 * and keeps its places rather than rounding to a coin it is not.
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
