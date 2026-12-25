import { RunDayText } from "@/modules/maker/components/RunDayText";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar, Hammer, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { QueryFailure } from "@/components/ui/QueryResult";
import { showListControls, useFilteredList } from "@/hooks/useFilteredList";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { Pagination, PageActions } from "@/module-sdk";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import { DuplicateOrderButton } from "@/modules/maker/components/DuplicateOrderButton";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { usePlanFromLink } from "@/modules/maker/hooks/usePlanFromLink";
import { ProductionCreateSheet } from "@/modules/maker/components/ProductionCreateSheet";
import { ProductionListFilters } from "@/modules/maker/components/ProductionListFilters";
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

/** Cards or rows — see the catalog: the choice is remembered per list. */
const VIEW_STORAGE_KEY = "maker:production-view";

const PAGE_LIMIT = 50;

/**
 * Which of the four things the list has to say.
 *
 * Deriving it in one place beats re-deriving it at each render site: no branch spells
 * out "not failed and not loading and empty", and a new state is subtracted
 * only here.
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

/** A list with no answer yet has no count to give. */
function searchCount(search: string, state: ListState, count: number) {
  const answered = state === "empty" || state === "ready";
  return search && answered ? count : undefined;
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
 * The card's cost line. A snapshot only a completed run can write — drafts
 * read the dash honestly. A run in progress has taken its ingredients but has
 * no total yet, so it reads what it has taken so far, as its page does.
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
 * The card's financial result: a snapshot, per unit × actual output, that only
 * a completed run carries. Named and defined the way every production screen
 * names it.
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
            ? "text-accent-600"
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
      {/* Written on the card, as on a BOM card: a hover title never
          reached a finger. */}
      <p className="text-on-muted">{resultTerm.definition}</p>
    </div>
  );
}

/**
 * The sentence under the empty heading. A reader is not told to schedule a
 * run: that is the one thing this account cannot do about the empty list.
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
      sort: { default: "newest", narrows: false },
      dateFrom: { default: "", urlKey: "date_from" },
      dateTo: { default: "", urlKey: "date_to" },
    },
    { limit: PAGE_LIMIT },
  );
  const statusFilter =
    STATUS_FILTERS.find((status) => status === list.values.status) ?? "ALL";
  return { list, statusFilter };
}

export default function ProductionListPage() {
  const currency = useOrganizationCurrency();
  const { t, i18n } = useTranslation("maker");
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();

  const { list, statusFilter } = useRunListAddress();
  const { sort, dateFrom, dateTo } = list.values;
  const setSort = (value: string) => list.setFilter("sort", value);
  // The search narrows the rows already here, so it needs no pause.
  const search = list.searchInput;
  const [showCreate, setShowCreate] = useState(false);
  const { planned, clearPlan } = usePlanFromLink();
  const [showFilters, setShowFilters] = useState(false);
  const [viewMode, setViewMode] = useLocalStorage<"grid" | "list">(
    VIEW_STORAGE_KEY,
    "grid",
  );

  const activeFilterCount =
    (sort !== "newest" ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0);
  const hasActiveFilters = activeFilterCount > 0;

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
    search.trim().length > 0 || statusFilter !== "ALL" || hasActiveFilters;
  const controlsVisible = showListControls({ isLoading, total, isNarrowed });

  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  // Duplicating an order writes one, so an account that may only read the list
  // is not offered the action.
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
              label: t("productionList.newProduction"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setShowCreate(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite]);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ReadOnlyNotice module="maker" />
      {controlsVisible && (
        <ListControlBar
          search={{
            value: search,
            onChange: list.setSearchInput,
            placeholder: t("productionList.searchPlaceholder"),
          }}
          resultCount={searchCount(search, listState, filteredOrders.length)}
          primaryTabs={{
            value: statusFilter,
            onChange: (value) => list.setFilter("status", value),
            options: STATUS_FILTERS.map((status) => ({
              value: status,
              label: t(`productionList.status.${status.toLowerCase()}`, {
                defaultValue: status,
              }),
            })),
          }}
          filterButton={{
            activeCount: activeFilterCount,
            onClick: () => setShowFilters((prev) => !prev),
          }}
          viewToggle={{ mode: viewMode, onChange: setViewMode }}
        />
      )}

      {controlsVisible && showFilters && (
        <ProductionListFilters
          sort={sort}
          dateFrom={dateFrom}
          dateTo={dateTo}
          hasActiveFilters={hasActiveFilters}
          onSortChange={setSort}
          onDateFromChange={(value) => list.setFilter("dateFrom", value)}
          onDateToChange={(value) => list.setFilter("dateTo", value)}
          onReset={() => {
            setSort("newest");
            list.setFilter("dateFrom", "");
            list.setFilter("dateTo", "");
          }}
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
          <h3 className="text-xl font-semibold text-on mb-2">
            {isNarrowed
              ? t("productionList.noMatches.title")
              : t("productionList.empty.title")}
          </h3>
          <p className="text-on-secondary mb-8">
            <EmptyListSubtitle isNarrowed={isNarrowed} canWrite={canWrite} />
          </p>
          {/* Nothing to create from a search that found nothing — the CTA
              belongs to the genuinely empty list, and to an account that
              could submit the form. */}
          {!isNarrowed && canWrite && (
            <Button
              // Outline: the header's button is the view's one filled action.
              variant="outline"
              onClick={() => setShowCreate(true)}
              leftIcon={<Plus size={16} />}
            >
              {t("productionList.newProduction")}
            </Button>
          )}
        </Card>
      )}

      {/* An empty table is a header over nothing — the empty state above
          already speaks for a list with no rows. */}
      {listState === "ready" &&
        (viewMode === "list" ? (
          <ProductionTable
            orders={filteredOrders}
            onDuplicate={canWrite ? duplicate : undefined}
            isDuplicating={isDuplicating}
            sort={sort}
            onSortByCost={() =>
              setSort(sort === "cost_desc" ? "newest" : "cost_desc")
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
                  <h2 className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 font-semibold text-sm">
                    {/* The number is what tells two runs on the same product
                        apart; the product name alone never did. A legacy run
                        without a number falls back to the short UUID. The
                        name gives way first: the number wraps under it whole
                        instead of being cut mid-figure on a phone. */}
                    <Link
                      to={`/maker/production/${order.id}`}
                      className="min-w-0 max-w-full break-words py-1 hover:text-accent focus-visible:text-accent"
                    >
                      {order.output_template_name ?? (
                        <span className="font-mono text-xs text-on-muted">
                          {order.id.slice(0, 8)}…
                        </span>
                      )}
                    </Link>
                    {order.number && (
                      <span
                        className="shrink-0 whitespace-nowrap font-mono text-xs text-on-muted font-normal"
                        data-testid="maker-order-number"
                      >
                        {order.number}
                      </span>
                    )}
                  </h2>
                  <ProductionStatusBadge status={order.status} />
                </div>
                <div className="mt-3 text-sm">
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
                  <div className="text-on-muted text-xs mt-1 flex items-center gap-1">
                    <Calendar size={12} />
                    <RunDayText order={order} />
                  </div>
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  {/* Pre-0a orders carry no recipe reference. There is nothing
                    to open for them now that the by-product editor is gone —
                    an offer that leads nowhere is worse than no offer. */}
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

      <Pagination
        skip={list.skip}
        limit={list.limit}
        total={total}
        onPrev={list.onPrev}
        onNext={list.onNext}
      />

      <ProductionCreateSheet
        open={showCreate || planned !== undefined}
        onClose={() => {
          setShowCreate(false);
          clearPlan();
        }}
        onSuccess={(orderId) => {
          setShowCreate(false);
          navigate(`/maker/production/${orderId}`);
        }}
        preselectedProduct={planned}
      />
    </div>
  );
}
