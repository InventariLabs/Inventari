import { Fragment, memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/Checkbox";
import { Table, Th } from "@/module-sdk";
import type { Item, CategoryDTO, StorageLocationSummary } from "@/types";
import type { ListRow } from "@/modules/inventory/lib/packs";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useWindowedRows } from "@/modules/shared/hooks/useWindowedRows";
import { ItemTableRow } from "./ItemTableRow";
import { ColumnProbe } from "./ColumnProbe";
import { groupItemsByCategory } from "./groupItemsByCategory";

/** Sort keys the list offers; only some of them have a column of their own. */
type ItemSortBy = "created_at" | "name" | "quantity" | "expiry_date";
type ColumnSortBy = Exclude<ItemSortBy, "created_at">;

interface ItemTableProps {
  items: ListRow[];
  storages?: StorageLocationSummary[];
  categories?: CategoryDTO[];
  enabledModules: string[];
  /** What the list is ordered by — reflected as `aria-sort` on that column. */
  sortBy?: ItemSortBy;
  sortOrder?: "asc" | "desc";
  /** Given, the headings of the sortable columns are buttons. */
  onSortChange?: (by: ColumnSortBy, order: "asc" | "desc") => void;
  /** Group rows under per-category header rows. Off by default. */
  groupByCategory?: boolean;
  onItemClick: (item: Item) => void;
  /** The record whose card is open; its row is marked. */
  openItemId?: string | null;
  /** Whether the rows may be selected — the bulk actions all write. */
  canWrite?: boolean;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
}

export default memo(function ItemTable({
  items,
  storages,
  categories,
  enabledModules,
  sortBy,
  sortOrder,
  onSortChange,
  groupByCategory = false,
  onItemClick,
  openItemId,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  canWrite = true,
}: ItemTableProps) {
  const { t } = useTranslation(["items", "categories", "common"]);

  const allSelected = items.length > 0 && selectedIds.length === items.length;

  // Date columns hide when no visible item has a date.
  const showFreezeDate = items.some((i) => i.freeze_date != null);
  const showExpiryDate = items.some((i) => i.expiry_date != null);

  // Module columns: one with no value on this page is dropped. A contributor needing a
  // query probes (`useHasValues`) and stays out until it answers. The answer holds per
  // page: carried over, it would mount cells that each query row by row.
  const allContributors = moduleRegistry.getColumnContributors(
    "items",
    enabledModules,
  );
  const pageKey = items.map((i) => i.id).join(",");
  const [probed, setProbed] = useState<
    Record<string, { pageKey: string; hasValues: boolean }>
  >({});
  const recordProbe = useCallback(
    (key: string, hasValues: boolean) => {
      setProbed((prev) =>
        prev[key]?.pageKey === pageKey && prev[key].hasValues === hasValues
          ? prev
          : { ...prev, [key]: { pageKey, hasValues } },
      );
    },
    [pageKey],
  );

  const contributors = allContributors.filter(
    ({ key, hasValue, useHasValues }) => {
      if (useHasValues)
        return probed[key]?.pageKey === pageKey && probed[key].hasValues;
      if (hasValue) return items.some(hasValue);
      return true;
    },
  );
  const extraBeforeName = contributors.filter(
    (c) => c.position === "after-name",
  );
  const extraBeforeActions = contributors.filter(
    (c) => c.position !== "after-name",
  );

  // `<table>` has no `fr`, so flexible columns go to `table-fixed` as percentages of
  // the flexible total, which the browser scales like `fr`.
  const columnWidths = useMemo(() => {
    const specs: string[] = [
      ...(canWrite ? ["3rem"] : []),
      "1.8fr",
      ...extraBeforeName.map((c) => c.width ?? "1fr"),
      // The location column holds a path, the longest text after the name.
      "1.5fr",
      "1.1fr",
      ...(showFreezeDate ? ["1fr"] : []),
      ...(showExpiryDate ? ["1.2fr"] : []),
      ...extraBeforeActions.map((c) => c.width ?? "1fr"),
    ];
    const frOf = (spec: string) =>
      spec.endsWith("fr") ? parseFloat(spec) || 1 : null;
    const frTotal = specs.reduce((sum, s) => sum + (frOf(s) ?? 0), 0);
    return specs.map((s) => {
      const fr = frOf(s);
      if (fr === null) return s;
      return `${((fr / frTotal) * 100).toFixed(2)}%`;
    });
  }, [
    canWrite,
    extraBeforeName,
    extraBeforeActions,
    showFreezeDate,
    showExpiryDate,
  ]);

  /** The active column reverses; another starts ascending. */
  const sortProps = (column: ColumnSortBy) => ({
    sort: sortBy === column ? sortOrder : undefined,
    onSort: onSortChange
      ? () =>
          onSortChange(
            column,
            sortBy === column && sortOrder === "asc" ? "desc" : "asc",
          )
      : undefined,
  });

  // Scrolls with the page: a nested scroll box caught wheel and touch.
  const rowKey = useCallback((index: number) => items[index].id, [items]);
  const { listRef, drawn, paddingTop, paddingBottom } =
    useWindowedRows<HTMLTableSectionElement>(items.length, () => 56, {
      // A full page of the default size is already worth windowing.
      from: 50,
      getItemKey: rowKey,
    });

  // Sticky on the cells: with `border-separate`, `<thead>` is not a sticky containing
  // block in every browser.
  const headerCellClass = "sticky top-0 z-10";

  const rowCommonProps = {
    canWrite,
    onItemClick,
    onToggleSelect,
    showFreezeDate,
    showExpiryDate,
    extraBeforeName,
    extraBeforeActions,
    storages,
    categories,
  };

  // Grouped rows sit under category headers, which breaks the windowed path's
  // positional indexing, so grouped renders unwindowed (a page is a few hundred rows at
  // most).
  const groups = useMemo(
    () =>
      groupByCategory
        ? groupItemsByCategory(items, categories, t("common:noCategory"), t)
        : null,
    [groupByCategory, items, categories, t],
  );

  return (
    <div>
      {allContributors
        .filter((c) => c.useHasValues)
        .map((c) => (
          <ColumnProbe
            key={c.key}
            columnKey={c.key}
            useHasValues={c.useHasValues!}
            items={items}
            onResult={recordProbe}
          />
        ))}

      <Table
        caption={t("title")}
        className="table-fixed border-separate border-spacing-y-0"
      >
        <colgroup>
          {columnWidths.map((width, i) => (
            <col key={i} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {canWrite && (
              <Th className={headerCellClass}>
                <Checkbox
                  touchTarget
                  checked={allSelected}
                  onChange={() =>
                    onSelectAll(allSelected ? [] : items.map((i) => i.id))
                  }
                  className="w-4 h-4 text-accent-600 focus:ring-accent-500"
                  aria-label={t("common:actions.selectAll", {
                    defaultValue: "Select all",
                  })}
                />
              </Th>
            )}
            <Th {...sortProps("name")} className={headerCellClass}>
              {t("table.product")}
            </Th>
            {extraBeforeName.map((c) => (
              <Th key={c.key} className={headerCellClass}>
                {t(c.label)}
              </Th>
            ))}
            <Th className={headerCellClass}>{t("table.location")}</Th>
            <Th
              {...sortProps("quantity")}
              className={`${headerCellClass} text-right`}
            >
              {t("table.quantity")}
            </Th>
            {showFreezeDate && (
              <Th className={headerCellClass}>{t("table.freezeDate")}</Th>
            )}
            {showExpiryDate && (
              <Th {...sortProps("expiry_date")} className={headerCellClass}>
                {/* A product row shows its nearest date. */}
                {items.some((item) => item.packs)
                  ? t("packs.nearestDate")
                  : t("table.expiryDate")}
              </Th>
            )}
            {extraBeforeActions.map((c) => (
              <Th key={c.key} className={headerCellClass}>
                {t(c.label)}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody ref={listRef}>
          {groups ? (
            groups.map((group) => (
              <Fragment key={group.key}>
                <tr>
                  <td
                    colSpan={columnWidths.length}
                    className="px-4 pt-4 pb-1.5 border-b border-border"
                  >
                    <div className="flex items-center gap-2">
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
                  </td>
                </tr>
                {group.items.map((item) => (
                  <ItemTableRow
                    key={item.id}
                    item={item}
                    isSelected={selectedIds.includes(item.id)}
                    isOpen={item.id === openItemId}
                    {...rowCommonProps}
                  />
                ))}
              </Fragment>
            ))
          ) : (
            <>
              {/* Spacer rows, not absolute positioning: a `<tr>` out of flow stops
                  being a table row for layout and screen readers. */}
              {paddingTop > 0 && (
                <tr aria-hidden="true" style={{ height: paddingTop }}>
                  <td colSpan={columnWidths.length} />
                </tr>
              )}
              {drawn.map(({ index, rowProps }) => (
                <ItemTableRow
                  key={items[index].id}
                  item={items[index]}
                  isSelected={selectedIds.includes(items[index].id)}
                  isOpen={items[index].id === openItemId}
                  rowProps={rowProps}
                  {...rowCommonProps}
                />
              ))}
              {paddingBottom > 0 && (
                <tr aria-hidden="true" style={{ height: paddingBottom }}>
                  <td colSpan={columnWidths.length} />
                </tr>
              )}
            </>
          )}
        </tbody>
      </Table>
    </div>
  );
});
