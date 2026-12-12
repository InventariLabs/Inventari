import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  CUSTOMER_ROLE_TYPES,
  EmptyState,
  Input,
  NativeSelect,
  QueryResult,
  ReadOnlyNotice,
  SearchableCombobox,
  useCanWrite,
  useDebounce,
  useHasPermission,
  useModulePageHeader,
  usePartnerPicker,
} from "@/module-sdk";

import type { PriceLine } from "../api/sales";
import { PriceLists } from "../components/PriceLists";
import { SalesTabs } from "../components/SalesTabs";
import { SettingsCard } from "../components/SettingsCard";
import {
  usePriceLists,
  usePrices,
  useSetBasePrice,
  useSetCustomerPrice,
} from "../hooks/useSales";

type Scope = "base" | "list" | "customer";

export default function PricesPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const canManage = useHasPermission("sales:manage");
  const withMargin = useHasPermission("sales:margin");
  const [scope, setScope] = useState<Scope>("base");
  const [listId, setListId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 250);
  const lists = usePriceLists();
  const picker = usePartnerPicker(CUSTOMER_ROLE_TYPES, partnerId || undefined);
  const scopeId =
    scope === "list" ? listId : scope === "customer" ? partnerId : "";
  const prices = usePrices({
    scope,
    scope_id: scopeId || undefined,
    q: debounced || undefined,
  });

  useEffect(() => {
    setHeader({
      title: t("prices.title"),
      actions: (
        <Button variant="outline" onClick={() => window.print()}>
          <Printer className="mr-1 h-4 w-4" aria-hidden="true" />
          {t("prices.print")}
        </Button>
      ),
    });
  }, [setHeader, t]);

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <Card className="flex flex-wrap items-end gap-3 p-4 print:hidden">
        <NativeSelect
          label={t("prices.scope")}
          value={scope}
          onChange={(event) => setScope(event.target.value as Scope)}
        >
          <option value="base">{t("prices.scopes.base")}</option>
          <option value="list">{t("prices.scopes.list")}</option>
          <option value="customer">{t("prices.scopes.customer")}</option>
        </NativeSelect>
        {scope === "list" ? (
          <NativeSelect
            label={t("prices.list")}
            value={listId}
            onChange={(event) => setListId(event.target.value)}
          >
            <option value="">{t("prices.chooseList")}</option>
            {(lists.data?.items ?? []).map((list) => (
              <option key={list.id} value={list.id}>
                {list.name}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {scope === "customer" ? (
          <SearchableCombobox
            id="sales-prices-customer"
            label={t("new.customerLabel")}
            options={picker.options}
            onSearchChange={picker.setSearch}
            loading={picker.loading}
            value={partnerId}
            onChange={setPartnerId}
            placeholder={t("new.chooseCustomer")}
            searchPlaceholder={t("new.searchCustomer")}
            emptyMessage={t("new.noCustomer")}
            title={t("new.customerLabel")}
          />
        ) : null}
        <Input
          label={t("prices.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Card>
      {scopeId || scope === "base" ? (
        <QueryResult query={prices}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                title={t("prices.empty")}
                description={t("prices.emptyHint")}
              />
            ) : (
              <PriceTable
                lines={data.items}
                scope={scope}
                partnerId={partnerId}
                withMargin={withMargin}
                editable={
                  canWrite &&
                  (scope === "customer" || (scope === "base" && canManage))
                }
              />
            )
          }
        </QueryResult>
      ) : (
        <EmptyState
          title={t(
            scope === "list" ? "prices.chooseList" : "new.chooseCustomer",
          )}
          description={t("prices.chooseHint")}
        />
      )}
      {scope === "list" || canManage ? (
        <PriceLists canManage={canManage} />
      ) : null}
      {canManage ? <SettingsCard /> : null}
    </div>
  );
}

function PriceTable({
  lines,
  scope,
  partnerId,
  withMargin,
  editable,
}: {
  lines: PriceLine[];
  scope: Scope;
  partnerId: string;
  withMargin: boolean;
  editable: boolean;
}) {
  const { t } = useTranslation("sales");
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[34rem] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-on-muted">
            <th className="px-4 py-2 font-medium">{t("lines.product")}</th>
            <th className="px-4 py-2 text-right font-medium">
              {t("prices.net")}
            </th>
            <th className="px-4 py-2 font-medium">{t("prices.source")}</th>
            <th className="px-4 py-2 text-right font-medium">
              {t("prices.vat")}
            </th>
            {withMargin ? (
              <>
                <th className="px-4 py-2 text-right font-medium">
                  {t("prices.cost")}
                </th>
                <th className="px-4 py-2 text-right font-medium">
                  {t("prices.margin")}
                </th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr
              key={line.product_template_id}
              className="border-b border-border last:border-b-0"
            >
              <td className="px-4 py-2">
                {line.name}
                {line.unit ? (
                  <span className="text-on-muted"> / {line.unit}</span>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {editable ? (
                  <PriceCell line={line} scope={scope} partnerId={partnerId} />
                ) : (
                  (line.price ?? "—")
                )}
              </td>
              <td className="px-4 py-2">
                {line.source ? (
                  <Badge variant="outline">
                    {t(`lines.source.${line.source}`, { name: "" })}
                  </Badge>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {line.tax_rate ? `${Number(line.tax_rate)}%` : "—"}
              </td>
              {withMargin ? (
                <>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {line.no_cost ? t("prices.noCost") : (line.cost ?? "—")}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {line.margin_percent ? `${line.margin_percent}%` : "—"}
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function PriceCell({
  line,
  scope,
  partnerId,
}: {
  line: PriceLine;
  scope: Scope;
  partnerId: string;
}) {
  const { t } = useTranslation("sales");
  const setBase = useSetBasePrice();
  const setCustomer = useSetCustomerPrice();
  const [value, setValue] = useState(line.price ?? "");
  useEffect(() => setValue(line.price ?? ""), [line.price]);
  const save = () => {
    const price = value.trim().replace(",", ".");
    if (
      price === "" ||
      Number.isNaN(Number(price)) ||
      price === (line.price ?? "")
    )
      return;
    if (scope === "base") {
      setBase.mutate({
        productId: line.product_template_id,
        price,
        version: line.version ?? undefined,
      });
    } else {
      setCustomer.mutate({
        partnerId,
        productId: line.product_template_id,
        price,
        version:
          scope === "customer" && line.source === "customer"
            ? (line.version ?? undefined)
            : undefined,
      });
    }
  };
  return (
    <Input
      aria-label={t("prices.priceOf", { name: line.name })}
      inputMode="decimal"
      className="w-28 text-right"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") save();
      }}
    />
  );
}
