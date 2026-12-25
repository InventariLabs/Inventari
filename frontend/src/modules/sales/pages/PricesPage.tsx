import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Printer, Search, SearchX } from "lucide-react";
import { toast } from "sonner";

import {
  Badge,
  Card,
  EmptyState,
  InlineQueryError,
  Input,
  NativeSelect,
  PageActions,
  Pagination,
  QueryResult,
  ReadOnlyNotice,
  Table,
  TableOrCards,
  Th,
  extractApiError,
  formatQuantityLocale,
  moneyForInput,
  getEveryPage,
  unitLabel,
  useCanWrite,
  useDebounce,
  useHasPermission,
  useModulePageHeader,
  useModules,
  useOrganizationCurrency,
} from "@/module-sdk";
import { CustomerPicker } from "@/modules/partners/moduleApi";

import { Disclosure } from "@/modules/shared/components/Disclosure";

import type { PriceLine } from "../api/sales";
import { PartnersOffNotice } from "../components/PartnersOffNotice";
import { PriceLists } from "../components/PriceLists";
import { PriceSource } from "../components/OrderStateBadge";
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

const PAGE_SIZE = 100;

function scopeIdOf(scope: Scope, listId: string, partnerId: string): string {
  if (scope === "list") return listId;
  if (scope === "customer") return partnerId;
  return "";
}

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
  const [offset, setOffset] = useState(0);
  const [printLines, setPrintLines] = useState<PriceLine[] | null>(null);
  const debounced = useDebounce(search.trim(), 250);
  const lists = usePriceLists();
  const scopeId = scopeIdOf(scope, listId, partnerId);
  const prices = usePrices({
    scope,
    scope_id: scopeId || undefined,
    q: debounced || undefined,
    limit: PAGE_SIZE,
    offset,
  });
  const filtered = Boolean(debounced);
  const currency =
    scope === "list"
      ? lists.data?.items.find((list) => list.id === listId)?.currency
      : undefined;

  const currentLines = prices.data?.items;
  const printPriceList = useCallback(async () => {
    try {
      const lines = await getEveryPage<PriceLine>("/sales/prices", {
        scope,
        scope_id: scopeId || undefined,
        q: debounced || undefined,
      });
      setPrintLines(lines);
    } catch {
      // Printing the page already on screen still beats a button that does nothing.
      setPrintLines(currentLines ?? []);
    }
  }, [scope, scopeId, debounced, currentLines]);

  useEffect(() => {
    if (!printLines) return;
    const timer = window.setTimeout(() => {
      window.print();
      setPrintLines(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [printLines]);

  useEffect(() => {
    setHeader({
      title: t("prices.title"),
      actions: (
        <PageActions
          size="default"
          actions={[
            {
              id: "print",
              label: t("prices.print"),
              icon: <Printer size={16} aria-hidden="true" />,
              variant: "outline",
              onSelect: () => void printPriceList(),
            },
          ]}
        />
      ),
    });
  }, [setHeader, t, printPriceList]);

  return (
    <div className="flex flex-col gap-5">
      <ReadOnlyNotice module="sales" right="manage" />
      <Card className="flex flex-wrap items-end gap-3 p-4 print:hidden">
        <NativeSelect
          label={t("prices.scope")}
          value={scope}
          onChange={(event) => {
            setOffset(0);
            setScope(event.target.value as Scope);
          }}
        >
          <option value="base">{t("prices.scopes.base")}</option>
          <option value="list">{t("prices.scopes.list")}</option>
          <option value="customer">{t("prices.scopes.customer")}</option>
        </NativeSelect>
        {scope === "list" ? (
          <NativeSelect
            label={t("prices.list")}
            value={listId}
            onChange={(event) => {
              setOffset(0);
              setListId(event.target.value);
            }}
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
              onChange={(next) => {
                setOffset(0);
                setPartnerId(next);
              }}
              placeholder={t("new.chooseCustomer")}
              searchPlaceholder={t("new.searchCustomer")}
            />
          ) : (
            <PartnersOffNotice label={t("new.customerLabel")} />
          )
        ) : null}
        <Input
          type="search"
          aria-label={t("prices.search")}
          placeholder={t("prices.search")}
          leftIcon={<Search size={16} />}
          value={search}
          maxLength={100}
          onChange={(event) => {
            setOffset(0);
            setSearch(event.target.value);
          }}
        />
      </Card>
      {scope === "list" || canManage ? (
        <Disclosure
          title={t("prices.lists.title")}
          hint={t("prices.lists.hint")}
          data-testid="price-lists"
        >
          <PriceLists canManage={canManage} />
        </Disclosure>
      ) : null}
      {canManage ? <SettingsCard /> : null}
      {scopeId || scope === "base" ? (
        <QueryResult query={prices}>
          {(data) =>
            data.items.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={SearchX}
                  title={t("prices.noMatch")}
                  description={t("prices.noMatchHint")}
                />
              ) : (
                <EmptyState
                  title={t("prices.empty")}
                  description={t("prices.emptyHint")}
                />
              )
            ) : (
              <>
                <PriceTable
                  lines={data.items}
                  currency={currency}
                  scope={scope}
                  partnerId={partnerId}
                  withMargin={withMargin}
                  editable={
                    canWrite &&
                    (scope === "customer" || (scope === "base" && canManage))
                  }
                />
                <Pagination
                  skip={offset}
                  limit={PAGE_SIZE}
                  total={data.total}
                  totalCapped={data.total_capped}
                  onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  onNext={() => setOffset(offset + PAGE_SIZE)}
                  onPageChange={(next) => setOffset((next - 1) * PAGE_SIZE)}
                />
              </>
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
      {printLines ? (
        <div className="hidden print:block" data-testid="prices-print">
          <PriceTable
            lines={printLines}
            currency={currency}
            scope={scope}
            partnerId={partnerId}
            withMargin={withMargin}
            editable={false}
          />
        </div>
      ) : null}
    </div>
  );
}

interface PriceListProps {
  lines: PriceLine[];
  /** The list's own currency; the organization's where it names none. */
  currency: string | null | undefined;
  scope: Scope;
  partnerId: string;
  withMargin: boolean;
  editable: boolean;
}

function taxRateText(line: PriceLine): string {
  return line.tax_rate ? `${formatQuantityLocale(line.tax_rate)}%` : "—";
}

function marginText(line: PriceLine): string {
  return line.margin_percent
    ? `${formatQuantityLocale(line.margin_percent, 1)}%`
    : "—";
}

function costText(
  t: TFunction,
  money: ReturnType<typeof useMoney>,
  line: PriceLine,
  currency: string | null | undefined,
): string {
  return line.no_cost ? t("prices.noCost") : money(line.cost, currency);
}

function PriceTable(props: PriceListProps) {
  const { lines, currency, scope, partnerId, withMargin, editable } = props;
  const { t } = useTranslation("sales");
  const money = useMoney();
  const orgCurrency = useOrganizationCurrency();
  const shownCurrency = currency ?? orgCurrency;
  return (
    <TableOrCards
      table={
        <Card className="overflow-x-auto p-0">
          <Table caption={t("prices.title")} className="min-w-[34rem]">
            <thead>
              <tr>
                <Th>{t("lines.product")}</Th>
                <Th className="text-right">
                  <span>{t("prices.net")}</span>
                  {shownCurrency ? (
                    <span className="ml-1 text-on-muted">
                      ({shownCurrency})
                    </span>
                  ) : null}
                </Th>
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
                        <PriceSource
                          source={line.source}
                          name={line.source_name}
                        />
                      </Badge>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {taxRateText(line)}
                  </td>
                  {withMargin ? (
                    <>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {costText(t, money, line, currency)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {marginText(line)}
                      </td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      }
      cards={
        <Card className="p-0">
          <PriceCards {...props} />
        </Card>
      }
    />
  );
}

/** A phone gets one card per price: the table's six columns cut VAT, cost and
 *  margin at 390 px. */
function PriceCards({
  lines,
  currency,
  scope,
  partnerId,
  withMargin,
  editable,
}: PriceListProps) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const orgCurrency = useOrganizationCurrency();
  const shownCurrency = currency ?? orgCurrency;
  return (
    <ul className="divide-y divide-border text-sm">
      {lines.map((line) => (
        <li
          key={line.product_template_id}
          data-testid="price-card"
          className="space-y-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="font-medium text-on break-words">
              {line.name}
              {line.unit ? (
                <span className="text-on-muted">
                  {" "}
                  / {unitLabel(t, line.unit)}
                </span>
              ) : null}
            </p>
            {line.source ? (
              <div className="mt-1">
                <Badge variant="outline">
                  <PriceSource source={line.source} name={line.source_name} />
                </Badge>
              </div>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <div>
              <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                <span>{t("prices.net")}</span>
                {shownCurrency ? (
                  <span className="ml-1">({shownCurrency})</span>
                ) : null}
              </dt>
              <dd className="mt-0.5 text-sm text-on tabular-nums">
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
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                {t("prices.vat")}
              </dt>
              <dd className="mt-0.5 text-sm text-on tabular-nums">
                {taxRateText(line)}
              </dd>
            </div>
            {withMargin ? (
              <>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                    {t("prices.cost")}
                  </dt>
                  <dd className="mt-0.5 text-sm text-on tabular-nums">
                    {costText(t, money, line, currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                    {t("prices.margin")}
                  </dt>
                  <dd className="mt-0.5 text-sm text-on tabular-nums">
                    {marginText(line)}
                  </dd>
                </div>
              </>
            ) : null}
          </dl>
        </li>
      ))}
    </ul>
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
        : moneyForInput(line.price),
    );
  };
  // The field saves as it is left, with no button to answer, so it says what
  // happened. Awaited rather than given as callbacks of the call: leaving the
  // field can also leave the screen, and those would be dropped with it.
  const save = async (text: string) => {
    const price = text.trim().replace(",", ".");
    const productId = line.product_template_id;
    try {
      if (price === "") {
        if (scope === "base" && line.source === "base") {
          await removeBase.mutateAsync(productId);
        } else if (scope === "customer" && line.source === "customer") {
          await removeCustomer.mutateAsync({ partnerId, productId });
        } else {
          return;
        }
        toast.success(t("prices.removed", { name: line.name }));
        return;
      }
      const stored =
        line.price === null || line.price === undefined || line.price === ""
          ? null
          : Number(line.price);
      if (Number.isNaN(Number(price))) {
        toast.error(
          t("prices.unreadable", {
            name: line.name,
            typed: text.trim(),
            example: moneyForInput(1200.5),
          }),
        );
        return;
      }
      if (stored !== null && Number(price) === stored) return;
      if (scope === "base") {
        await setBase.mutateAsync({
          productId,
          price,
          version: line.version ?? undefined,
        });
      } else {
        await setCustomer.mutateAsync({
          partnerId,
          productId,
          price,
          version:
            scope === "customer" && line.source === "customer"
              ? (line.version ?? undefined)
              : undefined,
        });
      }
      toast.success(t("prices.saved", { name: line.name }));
    } catch (error) {
      toast.error(extractApiError(error, t("common:errors.actionFailed")));
    }
  };
  const commit = () => {
    if (draft === null) return;
    const text = draft;
    setDraft(null);
    void save(text);
  };
  return (
    <Input
      aria-label={t("prices.priceOf", { name: line.name })}
      inputMode="decimal"
      // Against the right edge in a table column, under its label in a card.
      wrapperClassName="w-28 md:ml-auto"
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
