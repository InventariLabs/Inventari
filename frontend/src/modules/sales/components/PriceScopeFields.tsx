import { useTranslation } from "react-i18next";

import { InlineQueryError, NativeSelect, useModules } from "@/module-sdk";
import { CustomerPicker } from "@/modules/partners/moduleApi";

import { usePriceLists } from "../hooks/useSales";
import type { PriceScope } from "../lib/priceLines";
import { PartnersOffNotice } from "./PartnersOffNotice";

interface PriceScopeFieldsProps {
  scope: PriceScope;
  onScopeChange: (scope: PriceScope) => void;
  listId: string;
  onListChange: (listId: string) => void;
  partnerId: string;
  onPartnerChange: (partnerId: string) => void;
}

/** Whose prices to show, and which list or customer when it is theirs. */
export function PriceScopeFields({
  scope,
  onScopeChange,
  listId,
  onListChange,
  partnerId,
  onPartnerChange,
}: PriceScopeFieldsProps) {
  const { t } = useTranslation("sales");
  const partnersEnabled = useModules().isModuleEnabled("partners");
  const lists = usePriceLists();
  return (
    <>
      <NativeSelect
        label={t("prices.scope")}
        value={scope}
        onChange={(event) => onScopeChange(event.target.value as PriceScope)}
      >
        <option value="base">{t("prices.scopes.base")}</option>
        <option value="list">{t("prices.scopes.list")}</option>
        <option value="customer">{t("prices.scopes.customer")}</option>
      </NativeSelect>
      {scope === "list" ? (
        <NativeSelect
          label={t("prices.list")}
          value={listId}
          onChange={(event) => onListChange(event.target.value)}
        >
          <option value="">{t("prices.chooseList")}</option>
          {(lists.data?.items ?? []).map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </NativeSelect>
      ) : null}
      {scope === "list" && lists.isError ? (
        <InlineQueryError
          error={lists.error}
          onRetry={() => void lists.refetch()}
        />
      ) : null}
      {scope === "customer" ? (
        partnersEnabled ? (
          <CustomerPicker
            id="sales-prices-customer"
            label={t("new.customerLabel")}
            value={partnerId}
            onChange={onPartnerChange}
            placeholder={t("new.chooseCustomer")}
            searchPlaceholder={t("new.searchCustomer")}
          />
        ) : (
          <PartnersOffNotice label={t("new.customerLabel")} />
        )
      ) : null}
    </>
  );
}
