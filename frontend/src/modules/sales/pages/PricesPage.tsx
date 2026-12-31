import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Printer, Search, SearchX, Warehouse } from "lucide-react";

import {
  Badge,
  Card,
  EmptyState,
  Input,
  PageActions,
  Pagination,
  QueryResult,
  ReadOnlyNotice,
  Table,
  Th,
  cn,
  getEveryPage,
  unitLabel,
  useCanWrite,
  useDebounce,
  useHasPermission,
  useModulePageHeader,
  useModules,
  useOrganizationCurrency,
  useRecordOnPhone,
} from "@/module-sdk";

import { Disclosure } from "@/modules/shared/components/Disclosure";

import type { PriceLine } from "../api/sales";
import { PhonePricesTop } from "../components/PhonePricesTop";
import { PriceCell } from "../components/PriceCell";
import { PriceLists } from "../components/PriceLists";
import { PriceRows } from "../components/PriceRows";
import {
  PriceOwnerField,
  PriceScopeFields,
  type PriceOwnerFieldProps,
} from "../components/PriceScopeFields";
import { PriceSource } from "../components/OrderStateBadge";
import { SettingsCard, ShipsFromSheet } from "../components/SettingsCard";
import { usePriceLists, usePrices } from "../hooks/useSales";
import { useUnitMoney } from "../lib/money";
import {
  costText,
  marginText,
  taxRateText,
  type PriceListProps,
  type PriceScope,
} from "../lib/priceLines";

const PAGE_SIZE = 100;
const SEARCH_MAX_LENGTH = 100;

function scopeIdOf(
  scope: PriceScope,
  listId: string,
  partnerId: string,
): string {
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
  const [scope, setScope] = useState<PriceScope>("base");
  const [listId, setListId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const onPhone = useRecordOnPhone();
  const [shipsFromOpen, setShipsFromOpen] = useState(false);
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
  const list =
    scope === "list"
      ? lists.data?.items.find((one) => one.id === listId)
      : undefined;
  const currency = list?.currency;
  const changeSearch = (next: string) => {
    setOffset(0);
    setSearch(next);
  };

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
            ...(canManage
              ? [
                  {
                    id: "ships-from",
                    label: t("settings.title"),
                    icon: <Warehouse size={16} aria-hidden="true" />,
                    only: "phone" as const,
                    onSelect: () => setShipsFromOpen(true),
                  },
                ]
              : []),
          ]}
        />
      ),
    });
  }, [setHeader, t, printPriceList, canManage]);

  const shown = {
    currency,
    scope,
    partnerId,
    withMargin,
    editable:
      canWrite && (scope === "customer" || (scope === "base" && canManage)),
  };
  const owner = {
    scope,
    listId,
    onListChange: (next: string) => {
      setOffset(0);
      setListId(next);
    },
    partnerId,
    onPartnerChange: (next: string) => {
      setOffset(0);
      setPartnerId(next);
    },
  };
  const scopeFields = (
    <PriceScopeFields
      {...owner}
      onScopeChange={(next) => {
        setOffset(0);
        setScope(next);
      }}
    />
  );
  const priceLists =
    scope === "list" || canManage ? (
      <Disclosure
        title={t("prices.lists.title")}
        hint={t(onPhone ? "prices.lists.hintShort" : "prices.lists.hint")}
        data-testid="price-lists"
      >
        <PriceLists canManage={canManage} />
      </Disclosure>
    ) : null;

  return (
    <div
      className={cn("flex flex-col", onPhone ? "gap-3" : "gap-3.5 md:gap-5")}
    >
      <ReadOnlyNotice module="sales" right="manage" />
      {onPhone ? (
        <PhonePricesTop
          search={{
            value: search,
            onChange: changeSearch,
            placeholder: t("prices.search"),
            maxLength: SEARCH_MAX_LENGTH,
          }}
          scopeFields={scopeFields}
          scope={scope}
          listName={list?.name}
          partnerId={partnerId}
          currency={currency}
          onClear={() => {
            setOffset(0);
            setScope("base");
          }}
        >
          {priceLists}
        </PhonePricesTop>
      ) : (
        <>
          <Card className="flex flex-wrap items-end gap-3 p-4 print:hidden">
            {scopeFields}
            <Input
              type="search"
              aria-label={t("prices.search")}
              placeholder={t("prices.search")}
              leftIcon={<Search size={16} />}
              value={search}
              maxLength={SEARCH_MAX_LENGTH}
              onChange={(event) => changeSearch(event.target.value)}
            />
          </Card>
          {priceLists}
          {canManage ? <SettingsCard /> : null}
        </>
      )}
      {scopeId || scope === "base" ? (
        // A box holds text it could not read; other prices start with their own.
        <QueryResult key={`${scope}:${scopeId}`} query={prices}>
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
                {onPhone ? (
                  <PriceRows {...shown} lines={data.items} />
                ) : (
                  <PriceTable {...shown} lines={data.items} />
                )}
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
      ) : (
        <NobodyChosen {...owner} />
      )}
      {canManage && onPhone ? (
        <ShipsFromSheet
          open={shipsFromOpen}
          onClose={() => setShipsFromOpen(false)}
        />
      ) : null}
      {printLines ? (
        <div className="hidden print:block" data-testid="prices-print">
          <PriceTable {...shown} lines={printLines} editable={false} />
        </div>
      ) : null}
    </div>
  );
}

/** What stands in for the prices until a list or a customer is chosen. */
function NobodyChosen(owner: PriceOwnerFieldProps) {
  const { t } = useTranslation("sales");
  const partnersEnabled = useModules().isModuleEnabled("partners");
  const onPhone = useRecordOnPhone();
  return (
    <>
      {/* A phone's filter sheet can close before anyone is chosen. */}
      {onPhone ? <PriceOwnerField {...owner} /> : null}
      {owner.scope === "customer" && !partnersEnabled ? null : (
        <EmptyState
          title={t(
            owner.scope === "list" ? "prices.chooseList" : "new.chooseCustomer",
          )}
          description={t("prices.chooseHint")}
        />
      )}
    </>
  );
}

function PriceTable({
  lines,
  currency,
  scope,
  partnerId,
  withMargin,
  editable,
}: PriceListProps) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const orgCurrency = useOrganizationCurrency();
  const shownCurrency = currency ?? orgCurrency;
  return (
    <Card className="overflow-x-auto p-0">
      <Table caption={t("prices.title")} className="min-w-[34rem]">
        <thead>
          <tr>
            <Th>{t("lines.product")}</Th>
            <Th className="text-right">
              <span>{t("prices.net")}</span>
              {shownCurrency ? (
                <span className="ml-1 text-on-secondary">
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
                    <PriceSource source={line.source} name={line.source_name} />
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
  );
}
