import { useTranslation } from "react-i18next";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import {
  formatUnitCost,
  roundUnitCost,
  roundUnitPrice,
} from "@/utils/unitCost";

export { formatUnitCost, roundUnitCost, roundUnitPrice };

/**
 * Format an amount the way this organization writes money.
 *
 * `formatMoney` takes the currency and the locale as arguments, and a call
 * site that omits them still renders something: a bare number followed by
 * "?" (no currency), grouped and pointed the American way (no locale). Both
 * read as a formatting bug rather than as the missing argument they are, so
 * a whole module went out with "0.00 ?" on a screen that knew the currency,
 * and with "PLN 0.00" where the interface language says "0,00 zł".
 *
 * The hook exists so those two arguments cannot be forgotten: it reads the
 * organization's currency and the interface language, and the call site
 * passes only the amount. Pass `currency` when the amount carries its own —
 * a purchase order in a supplier's currency, an imported price — and it wins
 * over the organization default.
 */
export function useMoney(): (
  amount: number | string | null | undefined,
  currency?: string | null,
) => string {
  const orgCurrency = useOrganizationCurrency();
  const { i18n } = useTranslation();
  const locale = i18n.language || "en";

  return (amount, currency) =>
    formatMoney(amount, currency ?? orgCurrency, locale);
}

/**
 * Format the price of one unit the way this organization writes money.
 *
 * An amount of one currency unit or more prints the currency's own places
 * (29.233945 a kilogram is 29.23), while a price below one keeps the places
 * it needs (0.125 a gram), up to the six a stored rate keeps. `useMoney` is
 * for amounts of money and `useUnitCost` for the cost of making a unit.
 *
 * A price stored on a record carries the currency it was received in, and
 * that one wins over the organization's: after a switch from USD to PLN a
 * 4300 USD record read "4300,00 zł". The call site passes the record's own
 * currency when it has one.
 */
export function useUnitPrice(): (
  amount: number | string | null | undefined,
  currency?: string | null,
) => string {
  const orgCurrency = useOrganizationCurrency();
  const { i18n } = useTranslation();
  const locale = i18n.language || "en";

  return (amount, currency) =>
    formatUnitPrice(amount, currency ?? orgCurrency, locale);
}

/**
 * Format the cost of making one unit the way this organization writes money.
 *
 * A cost of at least the currency's smallest coin prints the currency's own
 * places (0.930983 a piece is 0.93), while a cost below a grosz keeps the
 * places it needs (0.0075 a gram), up to the six a stored rate keeps.
 * `useMoney` is for amounts of money; this is for the cost of one unit.
 *
 * A price stored on a record carries the currency it was received in, and
 * that one wins over the organization's: after a switch from USD to PLN a
 * 4300 USD record read "4300,00 zł". The call site passes the record's own
 * currency when it has one.
 */
export function useUnitCost(): (
  amount: number | string | null | undefined,
  currency?: string | null,
) => string {
  const orgCurrency = useOrganizationCurrency();
  const { i18n } = useTranslation();
  const locale = i18n.language || "en";

  return (amount, currency) =>
    formatUnitCost(amount, currency ?? orgCurrency, locale);
}
