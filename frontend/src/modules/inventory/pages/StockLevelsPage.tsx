/**
 * /inventory/stock: how much of a product is at one place, out of which batch, and how
 * much is promised. Rows arrive ordered by place. Reservations are a column, never a
 * subtraction.
 */
import { useEffect, useMemo, useState } from "react";
import { pageTotal } from "@/modules/inventory/utils/pageTotal";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Boxes, CalendarClock, Layers, X, FilterX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { LocationCombobox } from "@/module-sdk";
import { useLocationsById } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { Pagination } from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { TableOrCards } from "@/module-sdk";
import { useFilteredList } from "@/hooks/useFilteredList";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useReturnTarget } from "@/hooks/useReturnTarget";
import { getStorageLocationPath, type LocationPathNode } from "@/utils/helpers";
import { isIdentifierRejection } from "@/lib/errors";
import { useStockQuants } from "../hooks/useStockQuants";
import { ModuleRecordsNotice } from "../components/stock/ModuleRecordsNotice";
import { StockQuantsTable } from "../components/stock/StockQuantsTable";
import { StockQuantCards } from "../components/stock/StockQuantCards";

const PAGE_SIZE = 50;

/**
 * Names only the set filters that narrow; the include-empty toggle widens, so it is
 * left out.
 */
function appliedStockFilters(
  t: TFunction,
  {
    locations,
    locationId,
    templateId,
    productName,
    search,
  }: {
    locations: LocationPathNode[];
    locationId: string;
    templateId: string;
    productName: string | null | undefined;
    search: string;
  },
): string[] {
  const chosen = locations.find((candidate) => candidate.id === locationId);
  const locationName = locationId
    ? chosen
      ? getStorageLocationPath(chosen, undefined, {}, locations)
      : t("inventory:stock.filters.oneStorage")
    : undefined;
  return [
    locationName &&
      t("inventory:stock.empty.filterNames.location", { value: locationName }),
    templateId &&
      t("inventory:stock.empty.filterNames.product", {
        value: productName ?? t("inventory:stock.filters.oneProduct"),
      }),
    search.trim() &&
      t("inventory:stock.empty.filterNames.search", { value: search.trim() }),
  ].filter((name): name is string => Boolean(name));
}

/** What the report of a day is narrowed to: what this list is narrowed to. */
function asOfQuery(search: string, locationId: string): string {
  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (locationId) params.set("location", locationId);
  return params.toString();
}

export default function StockLevelsPage() {
  const { t } = useTranslation(["inventory", "common"]);
  const { setHeader } = useModulePageHeader();
  const navigate = useNavigate();
  const backTo = useReturnTarget();

  // The product list's filter factory: debounced search, URL filters, page reset on
  // change. Other screens link with `location` and `template` (e.g. `?template=` from a
  // product card).
  const filters = useFilteredList(
    {
      location: { default: "", urlKey: "location" },
      product: { default: "", urlKey: "template" },
      // Widens the list, so clearing filters leaves it.
      includeEmpty: { default: false, urlKey: "include_empty", narrows: false },
    },
    { searchDebounceMs: 400, limit: PAGE_SIZE },
  );

  const locationId = String(filters.values.location);
  const templateId = String(filters.values.product);
  const includeEmpty = Boolean(filters.values.includeEmpty);
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    setHeader({
      title: t("inventory:stock.title"),
      subtitle: t("inventory:stock.subtitle"),
      backTo,
    });
  }, [setHeader, t, backTo]);

  // The filtered place read by id, archived included: a storage card links here and it
  // may be archived later.
  const { byId: namedPlaces } = useLocationsById([locationId]);
  const locations = useMemo(() => [...namedPlaces.values()], [namedPlaces]);

  const quantFilters = useMemo(
    () => ({
      location_id: locationId || undefined,
      product_template_id: templateId || undefined,
      include_empty: includeEmpty || undefined,
      // Searched on the server: filtering the current page would miss matches.
      search: filters.search || undefined,
      limit: filters.limit,
      offset: filters.skip,
    }),
    [
      locationId,
      templateId,
      includeEmpty,
      filters.search,
      filters.limit,
      filters.skip,
    ],
  );

  const { data, isLoading, isError, error, refetch } =
    useStockQuants(quantFilters);
  // An unreadable `?template=` is a broken filter, not an outage: clearing it fixes it,
  // retrying does not.
  const invalidTemplateFilter =
    isError && Boolean(templateId) && isIdentifierRejection(error);
  const rows = data?.items ?? [];
  // A large organization's list stops counting at `total` and says so.
  const { total, totalCapped } = pageTotal(data);

  const activeFilterCount =
    (locationId ? 1 : 0) + (includeEmpty ? 1 : 0) + (templateId ? 1 : 0);

  // The empty state names only set filters.
  const appliedFilters = appliedStockFilters(t, {
    locations,
    locationId,
    templateId,
    productName: rows[0]?.product_name,
    search: filters.search,
  });

  return (
    <div className="space-y-4 md:space-y-6">
      <ListControlBar
        search={{
          value: filters.searchInput,
          onChange: filters.setSearchInput,
          placeholder: t("inventory:stock.searchPlaceholder"),
        }}
        filterButton={{
          activeCount: activeFilterCount,
          onClick: () => setShowFilters((previous) => !previous),
        }}
        resultCount={isError ? undefined : total}
        resultCountCapped={totalCapped}
        resultCountLabel={t("inventory:stock.rows", { count: total })}
        primaryAction={
          // Batches (the only place to enter a recall) are reached from here; a fourth
          // stock menu entry would bury the three daily ones.
          <>
            <Button
              variant="outline"
              leftIcon={<Layers size={16} />}
              onClick={() => navigate("/inventory/lots")}
            >
              {t("inventory:lots.title")}
            </Button>
            <Button
              variant="outline"
              leftIcon={<CalendarClock size={16} />}
              onClick={() =>
                navigate(
                  `/inventory/stock/as-of?${asOfQuery(filters.searchInput, locationId)}`,
                )
              }
            >
              {t("inventory:asOf.title")}
            </Button>
          </>
        }
      />

      {showFilters && (
        <Card className="p-4">
          <div className="flex flex-wrap items-end gap-4">
            <LocationCombobox
              label={t("inventory:stock.filters.location")}
              title={t("inventory:stock.filters.location")}
              creatable={false}
              wrapperClassName="w-full sm:w-64"
              // Archived places too: a card links here with its own.
              scope={{ includeArchived: true }}
              value={locationId}
              onChange={(id) => filters.setFilter("location", id)}
              placeholder={t("inventory:stock.filters.anyLocation")}
              searchPlaceholder={t("common:actions.search")}
              emptyMessage={t("common:noResults")}
              clearable
              clearLabel={t("inventory:stock.filters.anyLocation")}
            />
            <Checkbox
              label={
                <span className="text-sm text-on-secondary">
                  {t("inventory:stock.filters.includeEmpty")}
                  <span className="block text-xs text-on-muted">
                    {t("inventory:stock.filters.includeEmptyHint")}
                  </span>
                </span>
              }
              checked={includeEmpty}
              onChange={(event) =>
                filters.setFilter("includeEmpty", event.target.checked)
              }
            />
          </div>
        </Card>
      )}

      {/* The product filter has no control (it arrives from a product card), so show
          it, removable. */}
      {templateId && (
        <div className="flex flex-wrap items-center gap-2">
          {templateId && (
            <>
              <span className="text-sm text-on-secondary">
                {t("inventory:moves.filters.product")}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => filters.setFilter("product", "")}
                rightIcon={<X size={14} aria-hidden="true" />}
              >
                {invalidTemplateFilter
                  ? t("inventory:stock.filters.unknownProduct")
                  : (rows[0]?.product_name ??
                    t("inventory:moves.filters.oneProduct"))}
                <span className="sr-only">{t("common:actions.clear")}</span>
              </Button>
            </>
          )}
        </div>
      )}

      {isError ? (
        invalidTemplateFilter ? (
          <EmptyState
            icon={Boxes}
            title={t("inventory:stock.invalidFilter.title")}
            description={t("inventory:stock.invalidFilter.description")}
            primaryAction={
              <Button
                variant="outline"
                onClick={() => filters.setFilter("product", "")}
              >
                {t("inventory:stock.invalidFilter.clear")}
              </Button>
            }
          />
        ) : (
          <QueryFailure
            error={error}
            message={t("inventory:stock.loadFailed")}
            onRetry={() => void refetch()}
          />
        )
      ) : isLoading ? (
        <LoadingSpinner />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title={
            appliedFilters.length > 0
              ? t("inventory:stock.empty.filteredTitle")
              : t("inventory:stock.empty.title")
          }
          description={
            appliedFilters.length > 0
              ? t("inventory:stock.empty.filtered", {
                  count: appliedFilters.length,
                  filters: appliedFilters.join(" · "),
                })
              : t("inventory:stock.empty.description")
          }
          primaryAction={
            appliedFilters.length > 0 && (
              <EmptyStateAction
                label={t("inventory:clearFilters")}
                onClick={filters.clearFilters}
                variant="outline"
                leftIcon={FilterX}
              />
            )
          }
        />
      ) : (
        <>
          <ModuleRecordsNotice />
          <TableOrCards
            table={<StockQuantsTable rows={rows} />}
            cards={<StockQuantCards rows={rows} />}
          />
          <Pagination
            skip={filters.skip}
            limit={filters.limit}
            total={total}
            totalCapped={totalCapped}
            onPrev={filters.onPrev}
            onNext={filters.onNext}
            onPageChange={(next) => filters.setSkip((next - 1) * filters.limit)}
          />
        </>
      )}
    </div>
  );
}
