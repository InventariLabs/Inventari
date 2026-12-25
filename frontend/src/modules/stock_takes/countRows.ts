import type { Item } from "@/types";
import type { TranslateFn } from "@/types/i18n";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { numberTwins, recordMarks } from "@/modules/stock_takes/recordMarks";

export interface CountRowsQuery {
  allItemIds: string[];
  showDiscrepancies: boolean;
  locationLevelFilter: string;
  /** The shelf being counted: only its rows are shown. */
  shelfId: string | null;
  getItemById: (id: string) => Item | undefined;
  getStockTakeItem: (id: string) => StockTakeItem | undefined;
  hasDiscrepancy: (id: string) => boolean;
}

/** The rows of a count the filters leave, in the order they are walked. */
export function countRows(
  t: TranslateFn,
  {
    allItemIds,
    showDiscrepancies,
    locationLevelFilter,
    shelfId,
    getItemById,
    getStockTakeItem,
    hasDiscrepancy,
  }: CountRowsQuery,
) {
  const filteredIds = showDiscrepancies
    ? allItemIds.filter(hasDiscrepancy)
    : allItemIds;

  const addedAt = (itemId: string) => getItemById(itemId)?.created_at ?? "";

  // walk the rack in one pass — items with a location code come
  // first (sorted by code, then by name); uncoded items last by name.
  const orderedIds = [...filteredIds].sort((a, b) => {
    const locA = getStockTakeItem(a)?.shelf_location ?? "";
    const locB = getStockTakeItem(b)?.shelf_location ?? "";
    const nameA = getItemById(a)?.name ?? getStockTakeItem(a)?.item_name ?? "";
    const nameB = getItemById(b)?.name ?? getStockTakeItem(b)?.item_name ?? "";
    const keyA = `${locA === "" ? "\uffff" : locA} ${nameA}`;
    const keyB = `${locB === "" ? "\uffff" : locB} ${nameB}`;
    // Records of one product on one shelf in the order they came in, the
    // order their numbers below follow.
    return keyA.localeCompare(keyB) || addedAt(a).localeCompare(addedAt(b));
  });

  // Receipts into one place leave one record each, and nothing but where
  // they came from tells them apart: the rows of one product, batch and
  // place are numbered in the order they were added and carry that moment,
  // so neither the eye nor a screen reader meets the same row twice. Grouped
  // over the whole count, not the rows a filter leaves, so a row keeps its
  // number when the discrepancy filter hides its siblings.
  const twinOf = numberTwins(
    allItemIds.map((itemId) => ({
      id: itemId,
      key: [
        getStockTakeItem(itemId)?.location_id,
        getItemById(itemId)?.name ?? getStockTakeItem(itemId)?.item_name,
        ...recordMarks(t, getItemById(itemId), getStockTakeItem(itemId)),
      ].join("|"),
      added: addedAt(itemId),
    })),
    (a, b) => a.localeCompare(b),
  );

  const levelMatches = (itemId: string): boolean => {
    if (!locationLevelFilter) return true;
    const loc = getStockTakeItem(itemId)?.shelf_location ?? "";
    return loc.split("-")[0] === locationLevelFilter;
  };
  const onShelf = (itemId: string): boolean =>
    !shelfId || getStockTakeItem(itemId)?.location_id === shelfId;
  return {
    visibleIds: orderedIds.filter(
      (itemId) => levelMatches(itemId) && onShelf(itemId),
    ),
    twinOf,
    // A shelf with rows that a filter hides is not an empty shelf.
    shelfHasRows: allItemIds.some(onShelf),
  };
}
