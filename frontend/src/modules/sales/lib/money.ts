import { useTranslation } from "react-i18next";

import { formatQuantityLocale, useOrganizationCurrency } from "@/module-sdk";

/** A string amount from the API, shown with its currency in the reader's locale. */
function formatMoney(
  amount: string | null | undefined,
  currency: string | null | undefined,
  locale: string,
): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const value = Number(amount);
  if (!Number.isFinite(value)) return amount;
  const plain = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // No currency is invented: an amount whose currency is not known yet shows as a bare number.
  if (!currency) return plain.format(value);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).format(value);
  } catch {
    return `${plain.format(value)} ${currency}`;
  }
}

/**
 * The formatter a screen uses: the order's own currency, or the
 * organization's when the order carries none.
 */
export function useMoney() {
  const { i18n } = useTranslation("sales");
  const organizationCurrency = useOrganizationCurrency();
  return (amount: string | null | undefined, currency?: string | null) =>
    formatMoney(amount, currency ?? organizationCurrency, i18n.language);
}

/** A quantity string without trailing zeros, in the reader's decimal mark. */
export function formatQty(value: string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return formatQuantityLocale(value) || String(number);
}
