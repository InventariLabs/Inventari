import type { TFunction } from "i18next";

import { formatQuantityLocale } from "@/module-sdk";

import type { PriceLine } from "../api/sales";
import type { useMoney } from "./money";

/** Whose prices are shown: the base ones, a price list's or a customer's. */
export type PriceScope = "base" | "list" | "customer";

export interface PriceListProps {
  lines: PriceLine[];
  /** The list's own currency; the organization's where it names none. */
  currency: string | null | undefined;
  scope: PriceScope;
  partnerId: string;
  withMargin: boolean;
  editable: boolean;
}

export function taxRateText(line: PriceLine): string {
  return line.tax_rate ? `${formatQuantityLocale(line.tax_rate)}%` : "—";
}

export function marginText(line: PriceLine): string {
  return line.margin_percent
    ? `${formatQuantityLocale(line.margin_percent, 1)}%`
    : "—";
}

export function costText(
  t: TFunction,
  money: ReturnType<typeof useMoney>,
  line: PriceLine,
  currency: string | null | undefined,
): string {
  return line.no_cost ? t("sales:prices.noCost") : money(line.cost, currency);
}
