import { useTranslation } from "react-i18next";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import { formatUnitCost, unitResult } from "@/utils/unitCost";

export { formatUnitCost, unitResult };

/**
 * `formatMoney` with the organization's currency and the interface language, so
 * neither can be forgotten. Pass `currency` when the amount has its own (a
 * supplier's currency); it wins.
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
 * Unit price: the currency's places from 1 up, below that as many as needed, up
 * to six. A record's own currency wins over the organization's (it may have
 * switched since). `useMoney` is for amounts, `useUnitCost` for making costs.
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
 * Cost of making one unit: the currency's places from its smallest coin up, below
 * that as many as needed, up to six. A record's own currency wins.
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
