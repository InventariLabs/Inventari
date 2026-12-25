import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  CUSTOMER_ROLE_TYPES,
  PhoneListTop,
  useOrganizationCurrency,
  usePartnerPicker,
  type PhoneListTopProps,
} from "@/module-sdk";

import type { PriceScope } from "../lib/priceLines";

interface PhonePricesTopProps {
  search: PhoneListTopProps["search"];
  /** The fields that choose whose prices are shown. */
  scopeFields: ReactNode;
  scope: PriceScope;
  listName: string | undefined;
  partnerId: string;
  currency: string | null | undefined;
  onClear: () => void;
  /** The price lists, between the search and the count line. */
  children: ReactNode;
}

/** The top of the prices on a phone: the search with the filter button, the
 *  price lists in one row, and whose prices the rows show. */
export function PhonePricesTop({
  search,
  scopeFields,
  scope,
  listName,
  partnerId,
  currency,
  onClear,
  children,
}: PhonePricesTopProps) {
  const { t } = useTranslation("sales");
  const orgCurrency = useOrganizationCurrency();
  const shownCurrency = currency ?? orgCurrency;
  const scopeName = {
    base: t("prices.scopes.base"),
    list: t("prices.scopes.list"),
    customer: t("prices.scopes.customer"),
  }[scope];
  return (
    <>
      <PhoneListTop
        search={search}
        sheet={{
          activeCount: scope === "base" ? 0 : 1,
          onClear,
          children: scopeFields,
        }}
      />
      {children}
      <div className="flex items-baseline justify-between gap-3 text-xs text-on-secondary">
        <span className="min-w-0 break-words" data-testid="prices-shown">
          {scope === "customer" && partnerId ? (
            <CustomerPricesOf partnerId={partnerId} />
          ) : (
            (listName ?? scopeName)
          )}
        </span>
        <span className="shrink-0">
          {t("prices.net")}
          {shownCurrency ? ` (${shownCurrency})` : null}
        </span>
      </div>
    </>
  );
}

/** The customer whose prices are shown, by name once it is known. */
function CustomerPricesOf({ partnerId }: { partnerId: string }) {
  const { t } = useTranslation("sales");
  const { options } = usePartnerPicker(CUSTOMER_ROLE_TYPES, partnerId);
  const name = options.find((option) => option.id === partnerId)?.name;
  return <>{name ?? t("prices.scopes.customer")}</>;
}
