import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PHONE_QUERY, PhoneList, TableOrCards } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import ItemTable from "@/modules/inventory/components/items/ItemTable";
import ItemMobileCard from "@/modules/inventory/components/items/ItemMobileCard";
import ItemPhoneRow from "@/modules/inventory/components/items/ItemPhoneRow";
import type { SwipeExit } from "@/modules/inventory/components/items/useSwipeExit";
import { groupItemsByCategory } from "@/modules/inventory/components/items/groupItemsByCategory";
import ItemsPagination from "@/modules/inventory/components/items/ItemsPagination";
import ItemsTotalsFooter from "@/modules/inventory/components/items/ItemsTotalsFooter";
import type { ListRow } from "@/modules/inventory/lib/packs";
import ItemsEmptyState, {
  type OutOfStockMatches,
} from "@/modules/inventory/components/items/ItemsEmptyState";
import { HiddenRecordsNotice } from "@/modules/shared/components/HiddenRecordsNotice";
import { QueryError } from "@/components/ui/QueryResult";
import type {
  Item,
  CategoryDTO,
  ItemAggregates,
  StorageLocationSummary,
} from "@/types";

interface ItemsContentProps {
  /** Set when the list request failed; the error says refusal from failure. */
  failure?: { error: unknown };
  isLoading: boolean;
  itemsResponse:
    { items: ListRow[]; total: number; total_capped?: boolean } | undefined;
  items: ListRow[];
  total: number;
  /** Whole-set sums for the footer — undefined while the query loads. */
  aggregates?: ItemAggregates;
  /** Group rows under per-category headers. */
  groupByCategory?: boolean;
  /** Rows the module filter keeps off the list; 0 until a probe says more. */
  hiddenCount?: number;
  outOfStock?: OutOfStockMatches;
  /** A filter or chip is on — the empty answer below belongs to it. */
  hasFilters: boolean;
  /** Widens the list back to every row the account has. */
  onClearFilters: () => void;
  isPlaceholderData: boolean;
  storages: StorageLocationSummary[] | undefined;
  categories: CategoryDTO[] | undefined;
  filters: {
    searchInput?: string;
    setSearchInput?: (value: string) => void;
    skip: number;
    limit: number;
    sortBy?: "created_at" | "name" | "quantity" | "expiry_date";
    sortOrder?: "asc" | "desc";
  };
  enabledModules: string[];
  selectedItemIds: string[];
  selectionMode: boolean;
  /** The record whose card is open. */
  openItemId?: string | null;
  /** Whether the reader may change products; threaded to every row. */
  canWrite?: boolean;
  /** Whether an empty list may offer to add the first product. */
  canAddProduct?: boolean;
  onItemClick: (item: Item) => void;
  /** A card's right swipe: asks how much leaves the record. */
  onConsume: (id: string) => void;
  /** A card's left swipe: books the record as used up or thrown away. */
  onSwipeExit: SwipeExit;
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  /** A column heading of the table was pressed. */
  onSortChange?: (
    by: "name" | "quantity" | "expiry_date",
    order: "asc" | "desc",
  ) => void;
  onRefetch: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
}

export default function ItemsContent({
  failure,
  isLoading,
  itemsResponse,
  items,
  total,
  aggregates,
  groupByCategory = false,
  hiddenCount,
  outOfStock,
  hasFilters,
  onClearFilters,
  isPlaceholderData,
  storages,
  categories,
  filters,
  enabledModules,
  selectedItemIds,
  selectionMode,
  openItemId,
  onItemClick,
  onConsume,
  onSwipeExit,
  onToggleSelect,
  onSelectAll,
  onSortChange,
  onRefetch,
  onPrevPage,
  onNextPage,
  onPageChange,
  onLimitChange,
  canWrite = true,
  canAddProduct = canWrite,
}: ItemsContentProps) {
  const { t } = useTranslation(["items", "common"]);
  // Below `md` the records are the shared phone rows; from there to the width
  // the table needs they stay cards.
  const isPhone = useMediaQuery(PHONE_QUERY);
  const mobileGroups = useMemo(
    () =>
      groupByCategory
        ? groupItemsByCategory(items, categories, t("common:noCategory"), t)
        : null,
    [groupByCategory, items, categories, t],
  );
  if (failure) {
    return (
      <QueryError
        error={failure.error}
        message={t("items:loadFailed")}
        onRetry={onRefetch}
      />
    );
  }

  if (isLoading && !itemsResponse) {
    return (
      <Card className="flex flex-col items-center justify-center py-20 border-dashed border">
        <p className="text-on-muted font-medium uppercase tracking-widest text-xs">
          {t("loadingProducts")}
        </p>
      </Card>
    );
  }

  if (items.length === 0) {
    const searchTerm = filters.searchInput?.trim() || "";
    const setSearch = filters.setSearchInput;
    const onClear = setSearch
      ? () => {
          setSearch("");
        }
      : undefined;
    return (
      <ItemsEmptyState
        canWrite={canWrite}
        canAddProduct={canAddProduct}
        hasFilters={hasFilters}
        searchTerm={searchTerm}
        onClearSearch={searchTerm ? onClear : undefined}
        onClearFilters={onClearFilters}
        hiddenCount={hiddenCount}
        outOfStock={outOfStock}
      />
    );
  }

  const Rows = isPhone ? PhoneList : CardStack;
  const renderRow = (item: ListRow, swipeHint: boolean) => {
    const row = {
      canWrite,
      item,
      storages,
      onItemClick,
      onConsume,
      onSwipeExit,
      isSelected: selectedItemIds.includes(item.id),
      onToggleSelect,
      selectionMode,
      swipeHint,
    };
    return isPhone ? (
      <ItemPhoneRow key={item.id} {...row} />
    ) : (
      <ItemMobileCard key={item.id} {...row} categories={categories} />
    );
  };

  return (
    <div
      className={`transition-opacity duration-200 ${isPlaceholderData ? "opacity-50 pointer-events-none" : "opacity-100"}`}
    >
      {/* The hidden counter belongs to the list, not to its empty state: a
          row in view does not silence it, and one hidden record behind three
          visible ones is exactly the case nobody spots alone. A phone says
          it in the list's count line instead. */}
      {!isPhone && (hiddenCount ?? 0) > 0 && (
        <div className="mb-3">
          <HiddenRecordsNotice
            message={t("hidden.inlineCount", { count: hiddenCount })}
            actionLabel={t("hidden.openSettings")}
          />
        </div>
      )}
      <TableOrCards
        // Nine columns do not fit a tablet.
        below="lg"
        table={
          <ItemTable
            canWrite={canWrite}
            openItemId={openItemId}
            items={items}
            storages={storages}
            categories={categories}
            enabledModules={enabledModules}
            sortBy={filters.sortBy}
            sortOrder={filters.sortOrder}
            groupByCategory={groupByCategory}
            onItemClick={onItemClick}
            selectedIds={selectedItemIds}
            onToggleSelect={onToggleSelect}
            onSelectAll={onSelectAll}
            onSortChange={onSortChange}
          />
        }
        cards={
          mobileGroups ? (
            <div className="space-y-2">
              {/* The swipe hint belongs to the first card on the page, whichever
              group it landed in — a flat index would restart per group. */}
              {(() => {
                let cardIndex = 0;
                return mobileGroups.map((group) => (
                  <div key={group.key} className="space-y-2">
                    <div className="flex items-center gap-2 px-1 pt-2">
                      {group.icon && (
                        <span className="text-base">{group.icon}</span>
                      )}
                      <span className="text-[10px] font-medium uppercase tracking-widest text-on-secondary">
                        {group.label}
                      </span>
                      <span className="text-[10px] text-on-muted tabular-nums">
                        {t("totals.positions", { count: group.items.length })}
                      </span>
                    </div>
                    <Rows>
                      {group.items.map((item) =>
                        renderRow(item, cardIndex++ === 0),
                      )}
                    </Rows>
                  </div>
                ));
              })()}
            </div>
          ) : (
            <Rows>
              {items.map((item, index) => renderRow(item, index === 0))}
            </Rows>
          )
        }
      />

      {/* Whole-set sums sit between the list and the pager — the pager
          answers "where am I", the footer answers "how much is this". */}
      <ItemsTotalsFooter aggregates={aggregates} />

      <ItemsPagination
        skip={filters.skip}
        limit={filters.limit}
        total={total}
        // The list stopped counting at `total` — see `Pagination`.
        totalCapped={itemsResponse?.total_capped}
        hidden={hiddenCount}
        onPrev={onPrevPage}
        onNext={onNextPage}
        onPageChange={onPageChange}
        onLimitChange={onLimitChange}
      />
    </div>
  );
}

function CardStack({ children }: { children: ReactNode }) {
  return <div className="space-y-2">{children}</div>;
}
