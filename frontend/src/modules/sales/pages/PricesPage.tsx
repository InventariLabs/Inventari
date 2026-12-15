import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  CUSTOMER_ROLE_TYPES,
  EmptyState,
  InlineQueryError,
  Input,
  NativeSelect,
  QueryResult,
  ReadOnlyNotice,
  SearchableCombobox,
  Table,
  Th,
  formatQuantityLocale,
  decimalForInput,
  unitLabel,
  useCanWrite,
  useDebounce,
  useHasPermission,
  useModulePageHeader,
  useModules,
  usePartnerPicker,
} from "@/module-sdk";

import type { PriceLine } from "../api/sales";
import { PartnersOffNotice } from "../components/PartnersOffNotice";
import { PriceLists } from "../components/PriceLists";
import { PriceSource } from "../components/OrderStateBadge";
import { SalesTabs } from "../components/SalesTabs";
import { SettingsCard } from "../components/SettingsCard";
import {
  usePriceLists,
  usePrices,
  useRemoveBasePrice,
  useRemoveCustomerPrice,
  useSetBasePrice,
  useSetCustomerPrice,
} from "../hooks/useSales";
import { useMoney } from "../lib/money";

type Scope = "base" | "list" | "customer";

export default function PricesPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const canManage = useHasPermission("sales:manage");
  const withMargin = useHasPermission("sales:margin");
  const { isModuleEnabled } = useModules();
  const partnersEnabled = isModuleEnabled("partners");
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
        {scope === "list" && lists.isError ? (
          <InlineQueryError
            error={lists.error}
            onRetry={() => void lists.refetch()}
          />
        ) : null}
        {scope === "customer" ? (
          partnersEnabled ? (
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
          ) : (
            <PartnersOffNotice label={t("new.customerLabel")} />
          )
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
                currency={
                  scope === "list"
                    ? lists.data?.items.find((list) => list.id === listId)
                        ?.currency
                    : undefined
                }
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
      ) : scope === "customer" && !partnersEnabled ? null : (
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
  currency,
  scope,
  partnerId,
  withMargin,
  editable,
}: {
  lines: PriceLine[];
  /** The list's own currency; the organization's where it names none. */
  currency: string | null | undefined;
  scope: Scope;
  partnerId: string;
  withMargin: boolean;
  editable: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  return (
    <Card className="overflow-x-auto p-0">
      <Table caption={t("prices.title")} className="min-w-[34rem]">
        <thead>
          <tr>
            <Th>{t("lines.product")}</Th>
            <Th className="text-right">{t("prices.net")}</Th>
            <Th>{t("prices.source")}</Th>
            <Th className="text-right">{t("prices.vat")}</Th>
            {withMargin ? (
              <>
                <Th className="text-right">{t("prices.cost")}</Th>
                <Th className="text-right">{t("prices.margin")}</Th>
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
                  <span className="text-on-muted">
                    {" "}
                    / {unitLabel(t, line.unit)}
                  </span>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {editable ? (
                  <PriceCell
                    line={line}
                    currency={currency}
                    scope={scope}
                    partnerId={partnerId}
                  />
                ) : (
                  money(line.price, currency)
                )}
              </td>
              <td className="px-4 py-2">
                {line.source ? (
                  <Badge variant="outline">
                    <PriceSource source={line.source} name={line.source_name} />
                  </Badge>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {line.tax_rate
                  ? `${formatQuantityLocale(line.tax_rate)}%`
                  : "—"}
              </td>
              {withMargin ? (
                <>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {line.no_cost
                      ? t("prices.noCost")
                      : money(line.cost, currency)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {line.margin_percent
                      ? `${formatQuantityLocale(line.margin_percent, 1)}%`
                      : "—"}
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function PriceCell({
  line,
  currency,
  scope,
  partnerId,
}: {
  line: PriceLine;
  /** The list's own currency; the organization's where it names none. */
  currency: string | null | undefined;
  scope: Scope;
  partnerId: string;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const setBase = useSetBasePrice();
  const setCustomer = useSetCustomerPrice();
  const removeBase = useRemoveBasePrice();
  const removeCustomer = useRemoveCustomerPrice();
  // While the field is being typed in it holds the plain decimal; otherwise it
  // shows the stored price in the reader's money format.
  const [draft, setDraft] = useState<string | null>(null);
  const shown =
    line.price === null || line.price === undefined || line.price === ""
      ? ""
      : money(line.price, currency);
  const value = draft ?? shown;
  const startEditing = () => {
    setDraft(
      line.price === null || line.price === undefined || line.price === ""
        ? ""
        : decimalForInput(line.price),
    );
  };
  const save = (text: string) => {
    const price = text.trim().replace(",", ".");
    if (price === "") {
      if (scope === "base" && line.source === "base") {
        removeBase.mutate(line.product_template_id);
      } else if (scope === "customer" && line.source === "customer") {
        removeCustomer.mutate({
          partnerId,
          productId: line.product_template_id,
        });
      }
      return;
    }
    const stored =
      line.price === null || line.price === undefined || line.price === ""
        ? null
        : Number(line.price);
    if (
      Number.isNaN(Number(price)) ||
      (stored !== null && Number(price) === stored)
    ) {
      return;
    }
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
  const commit = () => {
    if (draft === null) return;
    const text = draft;
    setDraft(null);
    save(text);
  };
  return (
    <Input
      aria-label={t("prices.priceOf", { name: line.name })}
      inputMode="decimal"
      wrapperClassName="w-28"
      className="text-right"
      value={value}
      onFocus={startEditing}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
