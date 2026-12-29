import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { typedDecimal, useOrganizationCurrency } from "@/module-sdk";

import type { Counted } from "../api/rentals";

/**
 * An amount from the API in its own currency, or the organization's when it carries
 * none, written for the reader's language.
 */
export function useMoney() {
  const { i18n } = useTranslation("rentals");
  const organizationCurrency = useOrganizationCurrency();
  return (amount: string | number, currency?: string | null) => {
    const code = currency ?? organizationCurrency;
    const value = Number(amount);
    if (!code) return plainAmount(value, i18n.language);
    return new Intl.NumberFormat(i18n.language, {
      style: "currency",
      currency: code,
    }).format(value);
  };
}

/** An amount without its currency, for a table that names the currency once. */
export function plainAmount(amount: string | number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount));
}

/**
 * A typed amount as the API reads it: null for an empty field, undefined for text
 * that is no amount.
 */
export function typedAmount(text: string): string | null | undefined {
  const written = typedDecimal(text.replace(/\s/g, ""));
  if (!written) return null;
  return /^\d{1,10}(\.\d{1,2})?$/.test(written) ? written : undefined;
}

/** How a window was counted, in words: "1 week + 3 days". */
export function countedText(t: TFunction<"rentals">, counted: Counted): string {
  const parts: string[] = [];
  if (counted.months) {
    parts.push(t("counted.months", { count: counted.months }));
  }
  if (counted.weeks) parts.push(t("counted.weeks", { count: counted.weeks }));
  if (counted.further && counted.days > 1) {
    parts.push(
      t("counted.days", { count: 1 }),
      t("counted.further", { count: counted.days - 1 }),
    );
  } else if (counted.days) {
    parts.push(t("counted.days", { count: counted.days }));
  }
  if (counted.hours) parts.push(t("counted.hours", { count: counted.hours }));
  return parts.join(" + ");
}
