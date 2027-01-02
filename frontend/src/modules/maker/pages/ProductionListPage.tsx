import { RunDayText } from "@/modules/maker/components/RunDayText";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar, Hammer, Plus } from "lucide-react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { QueryFailure } from "@/components/ui/QueryResult";
import { showListControls, useFilteredList } from "@/hooks/useFilteredList";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ListControlBar } from "@/components/ui/ListControlBar";
import {
  PHONE_QUERY,
  PageActions,
  Pagination,
  type PagingProps,
  PhoneList,
  useMediaQuery,
} from "@/module-sdk";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import { DuplicateOrderButton } from "@/modules/maker/components/DuplicateOrderButton";
import { NextStepLine } from "@/modules/maker/components/NextStepLine";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { startPath } from "@/modules/maker/lib/startPath";
import { ProductionListFilters } from "@/modules/maker/components/ProductionListFilters";
import { ProductionPhoneRow } from "@/modules/maker/components/ProductionPhoneRow";
import { ProductionPhoneTop } from "@/modules/maker/components/ProductionPhoneTop";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { ProductionTable } from "@/modules/maker/components/ProductionTable";
import type {
  ProductionOrder,
  ProductionStatus,
} from "@/modules/maker/types/maker";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { ProductionCoverageBadge } from "@/modules/maker/components/ProductionCoverageBadge";
import { ProductionShortageSignal } from "@/modules/maker/components/ProductionShortageSignal";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { useResultTerms } from "@/modules/maker/hooks/useResultTerms";

const STATUS_FILTERS: (ProductionStatus | "ALL")[] = [
  "ALL",
  "DRAFT",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
];

/** What is being made, then what is planned, then what is finished. */
const DEFAULT_SORT = "stage";

/** Cards or rows, remembered per list. */
const VIEW_STORAGE_KEY = "maker:production-view";

const PAGE_LIMIT = 50;

/**
 * Which of the four things the list has to say, decided here once so that no
 * render site spells out "not failed and not loading and empty".
 */
type ListState = "error" | "loading" | "empty" | "ready";

function listStateOf(
  isError: boolean,
  isLoading: boolean,
  count: number,
): ListState {
  if (isError) return "error";
  if (isLoading) return "loading";
  return count === 0 ? "empty" : "ready";
}

/**
 * What the run is sized at: the quantity somebody planned, or the estimate of a
 * run started from its ingredients.
 */
function CardSize({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const made =
    order.status === "COMPLETED" && order.actual_qty != null
      ? order.actual_qty
      : null;
  const qty = formatQuantityLocalized(
    t,
    made ?? order.planned_qty,
    order.output_uom_symbol,
  );
  if (made !== null) {
    return (
      <>
        {t("productionList.card.made")}: {qty}
      </>
    );
  }
  return order.planned_is_estimate ? (
    <>{t("fromIngredients.estimateSummary", { qty })}</>
  ) : (
    <>
      {t("productionList.card.qty")}: {qty}
    </>
  );
}

/**
 * The card's cost line. Only a completed run has a total; a run in progress
 * shows what it has taken so far, as its page does, and a draft shows the dash.
 */
function CardCost({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const inProgress = order.status === "IN_PROGRESS";
  const amount = inProgress ? order.material_cost : order.total_cost;
  // A total that leaves out an ingredient drawn with no cost says so; a run
  // with no total (cancelled, a draft) has no figure to explain.
  const unpriced = amount == null ? 0 : (order.uncosted_ingredients ?? 0);
  const gapId = `production-card-gap-${order.id}`;
  return (
    <div className="text-on-muted text-xs mt-1">
      {inProgress ? t("detail.card.takenSoFar") : t("productionList.card.cost")}
      :{" "}
      <CostFigure
        value={amount ?? null}
        priced={Number(amount) > 0 ? 1 : 0}
        unpriced={unpriced}
        announce={false}
        describedBy={gapId}
      />
      <CostGapNote
        id={gapId}
        priced={Number(amount) > 0 ? 1 : 0}
        unpriced={unpriced}
        names={order.uncosted_ingredient_names}
      />
    </div>
  );
}

/**
 * The card's financial result, a snapshot of per unit × actual output that only
 * a completed run carries. Named and defined as on every production screen.
 */
function CardResult({
  order,
  currency,
  language,
}: {
  order: ProductionOrder;
  currency: string | undefined;
  language: string;
}) {
  const { t } = useTranslation("maker");
  const resultTerm = useResultTerms();
  if (
    order.status !== "COMPLETED" ||
    order.result_per_unit === null ||
    order.actual_qty === null
  ) {
    return null;
  }
  return (
    <div className="text-xs mt-1">
      <p
        className={`font-medium ${
          Number(order.result_per_unit) >= 0
            ? "text-accent-700"
            : "text-red-500"
        }`}
      >
        {resultTerm.label}:{" "}
        {formatMoney(
          Number(order.result_per_unit) * Number(order.actual_qty),
          currency,
          language,
        )}
        <span className="text-on-muted font-normal">
          {" "}
          {t("productionList.card.resultPerUnit", {
            amount: formatUnitPrice(order.result_per_unit, currency, language),
            unit:
              unitLabel(t, order.output_uom_symbol) ||
              t("create.needs.unitFallback"),
          })}
        </span>
      </p>
      {/* Written on the card: a finger never reaches a hover title. */}
      <p className="text-on-muted">{resultTerm.definition}</p>
    </div>
  );
}

/**
 * The sentence under the empty heading. A reader is not told to schedule a run,
 * which this account cannot do.
 */
function EmptyListSubtitle({
  isNarrowed,
  canWrite,
}: {
  isNarrowed: boolean;
  canWrite: boolean;
}) {
  const { t } = useTranslation("maker");
  if (isNarrowed) return <>{t("productionList.noMatches.subtitle")}</>;
  if (canWrite) return <>{t("productionList.empty.subtitle")}</>;
  return <>{t("productionList.empty.subtitleReadOnly")}</>;
}

/** The list's search, filters, order and page, as the address holds them. */
function useRunListAddress() {
  const list = useFilteredList(
    {
      status: { default: "ALL" },
      sort: { default: DEFAULT_SORT, narrows: false },
      dateFrom: { default: "", urlKey: "date_from" },
      dateTo: { default: "", urlKey: "date_to" },
    },
    { limit: PAGE_LIMIT },
  );
  const statusFilter =
    STATUS_FILTERS.find((status) => status === list.values.status) ?? "ALL";
  return { list, statusFilter };
}

function activeFilterCountOf(values: {
  sort: string;
  dateFrom: string;
  dateTo: string;
}) {
  return [values.sort !== DEFAULT_SORT, values.dateFrom, values.dateTo].filter(
    Boolean,
  ).length;
}

/** What narrows and orders the list: a bar and a drawer, or a phone's top. */
function RunListTop({
  address: { list, statusFilter },
  paging,
  onPage,
  found,
  unanswered,
  viewMode,
  onViewMode,
}: {
  address: ReturnType<typeof useRunListAddress>;
  /** Its total is everything the filters leave, on all pages. */
  paging: PagingProps;
  /** The rows of this page, and those of them the search leaves. */
  onPage: number;
  found: number;
  /** The list is loading or failed, so there is nothing to count. */
  unanswered: boolean;
  viewMode: "grid" | "list";
  onViewMode: (mode: "grid" | "list") => void;
}) {
  const { t } = useTranslation("maker");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [showFilters, setShowFilters] = useState(false);
  const { sort, dateFrom, dateTo } = list.values;
  const activeFilterCount = activeFilterCountOf(list.values);
  const searchField = {
    value: list.searchInput,
    onChange: list.setSearchInput,
    placeholder: t("productionList.searchPlaceholder"),
  };
  const statusTabs = {
    value: statusFilter,
    onChange: (value: string) => list.setFilter("status", value),
    options: STATUS_FILTERS.map((status) => ({
      value: status,
      label: t(`productionList.status.${status.toLowerCase()}`, {
        defaultValue: status,
      }),
    })),
  };
  const filterFields = {
    sort,
    dateFrom,
    dateTo,
    onSortChange: (value: string) => list.setFilter("sort", value),
    onDateFromChange: (value: string) => list.setFilter("dateFrom", value),
    onDateToChange: (value: string) => list.setFilter("dateTo", value),
  };
  const resetFilters = () => {
    list.setFilter("sort", DEFAULT_SORT);
    list.setFilter("dateFrom", "");
    list.setFilter("dateTo", "");
  };

  if (isPhone) {
    return (
      <ProductionPhoneTop
        search={searchField}
        statusTabs={statusTabs}
        total={paging.total}
        onPage={onPage}
        found={found}
        unanswered={unanswered}
        onReset={resetFilters}
        {...filterFields}
      />
    );
  }
  return (
    <>
      <ListControlBar
        search={searchField}
        resultCount={list.searchInput && !unanswered ? found : undefined}
        paging={paging}
        primaryTabs={statusTabs}
        filterButton={{
          activeCount: activeFilterCount,
          onClick: () => setShowFilters((prev) => !prev),
        }}
        viewToggle={{ mode: viewMode, onChange: onViewMode }}
      />
      {showFilters && (
        <ProductionListFilters
          {...filterFields}
          hasActiveFilters={activeFilterCount > 0}
          onReset={resetFilters}
        />
      )}
    </>
  );
}

/**
 * A reorder task for a product made here links to the production list with
 * `?plan=<product>&quantity=<n>`: that asks for a plan, not for the list.
 */
export default function ProductionListPage() {
  const [params] = useSearchParams();
  const planned = params.get("plan");
  if (!planned) return <ProductionList />;
  return (
    <Navigate
      replace
      to={startPath({
        product: planned,
        quantity: params.get("quantity") ?? undefined,
        plan: true,
      })}
    />
  );
}

function ProductionList() {
  const currency = useOrganizationCurrency();
  const { t, i18n } = useTranslation("maker");
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();

  const isPhone = useMediaQuery(PHONE_QUERY);
  const { list, statusFilter } = useRunListAddress();
  const { sort, dateFrom, dateTo } = list.values;
  const setSort = (value: string) => list.setFilter("sort", value);
  // The search narrows the rows already here, so it needs no pause.
  const search = list.searchInput;
  const [viewMode, setViewMode] = useLocalStorage<"grid" | "list">(
    VIEW_STORAGE_KEY,
    "grid",
  );

  const statusParam =
    statusFilter === "ALL" ? undefined : (statusFilter as ProductionStatus);
  const {
    data: listResponse,
    isLoading,
    isError,
    error,
    refetch,
  } = useProductionOrders({
    status: statusParam,
    sort,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    skip: list.skip,
    limit: list.limit,
  });

  const orders = useMemo(() => listResponse?.items ?? [], [listResponse]);
  const total = listResponse?.total ?? 0;
  const isNarrowed =
    search.trim().length > 0 ||
    statusFilter !== "ALL" ||
    activeFilterCountOf(list.values) > 0;
  const controlsVisible = showListControls({ isLoading, total, isNarrowed });
  const paging = {
    skip: list.skip,
    limit: list.limit,
    total,
    onPrev: list.onPrev,
    onNext: list.onNext,
  };

  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  // Duplicating an order writes one, so a reader is not offered it.
  const canWrite = useCanWrite("maker");

  const filteredOrders = useMemo(() => {
    if (!search.trim()) return orders;
    const needle = search.toLowerCase();
    return orders.filter(
      (order) =>
        (order.output_template_name ?? "").toLowerCase().includes(needle) ||
        (order.number ?? "").toLowerCase().includes(needle) ||
        (order.output_lot_name ?? "").toLowerCase().includes(needle) ||
        (order.output_template_id ?? "").toLowerCase().includes(needle),
    );
  }, [orders, search]);

  const listState = listStateOf(isError, isLoading, filteredOrders.length);

  useEffect(() => {
    setHeader({
      title: t("productionList.title"),
      subtitle: t("productionList.subtitle"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: isPhone
                ? t("productionList.newShort")
                : t("productionList.newProduction"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => navigate("/maker/production/new"),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite, isPhone, navigate]);

  return (
    <div className="space-y-2 md:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ReadOnlyNotice module="maker" />
      {controlsVisible && (
        <RunListTop
          address={{ list, statusFilter }}
          paging={paging}
          onPage={orders.length}
          found={filteredOrders.length}
          unanswered={listState === "error" || listState === "loading"}
          viewMode={viewMode}
          onViewMode={setViewMode}
        />
      )}

      {listState === "error" && (
        <QueryFailure
          error={error}
          message={t("productionList.error")}
          onRetry={() => refetch()}
        />
      )}

      {listState === "loading" && (
        <div className="flex flex-col items-center justify-center py-16">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent-600 mb-4" />
          <p className="text-on-muted font-medium uppercase tracking-widest text-[10px]">
            {t("productionList.loading")}
          </p>
        </div>
      )}

      {listState === "empty" && (
        <Card className="p-12 text-center border border-dashed border-border bg-surface-card">
          <Hammer size={48} className="mx-auto text-on-muted mb-4" />
          <h2 className="text-base md:text-xl font-semibold text-on mb-2">
            {isNarrowed
              ? t("productionList.noMatches.title")
              : t("productionList.empty.title")}
          </h2>
          <p className="text-on-secondary mb-5 md:mb-8">
            <EmptyListSubtitle isNarrowed={isNarrowed} canWrite={canWrite} />
          </p>
          {/* Not offered for a search that found nothing, nor to an account
              that cannot submit the form. */}
          {!isNarrowed && canWrite && (
            <Button
              // Outline: the header's button is the view's one filled action.
              variant="outline"
              onClick={() => navigate("/maker/production/new")}
              leftIcon={<Plus size={16} />}
            >
              {t("productionList.newProduction")}
            </Button>
          )}
        </Card>
      )}

      {/* Without rows the empty state above speaks; an empty table would be a
          header over nothing. */}
      {listState === "ready" &&
        (isPhone ? (
          <PhoneList>
            {filteredOrders.map((order) => (
              <ProductionPhoneRow key={order.id} order={order} />
            ))}
          </PhoneList>
        ) : viewMode === "list" ? (
          <ProductionTable
            orders={filteredOrders}
            onDuplicate={canWrite ? duplicate : undefined}
            isDuplicating={isDuplicating}
            sort={sort}
            onSortByCost={() =>
              setSort(sort === "cost_desc" ? DEFAULT_SORT : "cost_desc")
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredOrders.map((order) => (
              <Card
                key={order.id}
                className="p-4 hover:shadow-md transition-shadow cursor-pointer"
                onClick={() => navigate(`/maker/production/${order.id}`)}
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 font-semibold text-sm">
                    <Link
                      to={`/maker/production/${order.id}`}
                      // The card's click would go there a second time.
                      onClick={(e) => e.stopPropagation()}
                      className="min-w-0 max-w-full break-words py-1 hover:text-accent focus-visible:text-accent"
                    >
                      {order.output_template_name ?? (
                        <span className="font-mono text-xs text-on-muted">
                          {order.id.slice(0, 8)}…
                        </span>
                      )}
                    </Link>
                  </h2>
                  <ProductionStatusBadge status={order.status} />
                </div>
                <div className="mt-3 text-sm">
                  <NextStepLine order={order} />
                  <div className="font-semibold">
                    <CardSize order={order} />
                  </div>
                  <CardCost order={order} />
                  <ProductionShortageSignal count={order.shortage_count} />
                  <ProductionCoverageBadge coverage={order.coverage} />
                  <CardResult
                    order={order}
                    currency={currency}
                    language={i18n.language}
                  />
                  {order.output_lot_name && (
                    <div
                      className="text-on-secondary text-xs mt-1"
                      data-testid="maker-order-batch"
                    >
                      {t("productionList.card.batch", {
                        batch: order.output_lot_name,
                      })}
                    </div>
                  )}
                  <div className="text-on-muted text-xs mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="flex items-center gap-1">
                      <Calendar size={12} />
                      <RunDayText order={order} />
                    </span>
                    {order.number && (
                      <span
                        className="whitespace-nowrap font-mono"
                        data-testid="maker-order-number"
                      >
                        {order.number}
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  {/* Some old orders carry no recipe reference, so there is
                      nothing to open for them. */}
                  {order.recipe_id && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/maker/recipes/${order.recipe_id}`);
                      }}
                      data-testid="maker-card-view-recipe-button"
                    >
                      {t("productionList.viewRecipe")}
                    </Button>
                  )}
                  {canWrite && (
                    <DuplicateOrderButton
                      orderId={order.id}
                      isDuplicating={isDuplicating}
                      onDuplicate={duplicate}
                      testId="maker-card-duplicate-button"
                    />
                  )}
                </div>
              </Card>
            ))}
          </div>
        ))}

      <Pagination {...paging} />
    </div>
  );
}
