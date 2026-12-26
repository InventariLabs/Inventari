import { useId } from "react";
import { useTranslation } from "react-i18next";

import { InlineQueryError, NativeSelect, useModules } from "@/module-sdk";
import { CustomerPicker } from "@/modules/partners/moduleApi";

import { usePriceLists } from "../hooks/useSales";
import type { PriceScope } from "../lib/priceLines";
import { PartnersOffNotice } from "./PartnersOffNotice";

export interface PriceOwnerFieldProps {
  scope: PriceScope;
  listId: string;
  onListChange: (listId: string) => void;
  partnerId: string;
  onPartnerChange: (partnerId: string) => void;
}

interface PriceScopeFieldsProps extends PriceOwnerFieldProps {
  onScopeChange: (scope: PriceScope) => void;
}

/** Whose prices to show, and which list or customer when it is theirs. */
export function PriceScopeFields({
  onScopeChange,
  ...owner
}: PriceScopeFieldsProps) {
  const { t } = useTranslation("sales");
  return (
    <>
      <NativeSelect
        label={t("prices.scope")}
        value={owner.scope}
        onChange={(event) => onScopeChange(event.target.value as PriceScope)}
      >
        <option value="base">{t("prices.scopes.base")}</option>
        <option value="list">{t("prices.scopes.list")}</option>
        <option value="customer">{t("prices.scopes.customer")}</option>
      </NativeSelect>
      <PriceOwnerField {...owner} />
    </>
  );
}

/** The list or the customer whose prices are shown; nothing for base prices. */
export function PriceOwnerField({
  scope,
  listId,
  onListChange,
  partnerId,
  onPartnerChange,
}: PriceOwnerFieldProps) {
  const { t } = useTranslation("sales");
  const customerFieldId = useId();
  const partnersEnabled = useModules().isModuleEnabled("partners");
  const lists = usePriceLists();
  return (
    <>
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
            id={customerFieldId}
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
