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
  /** Both by item id: the sort looks a row up in every comparison. */
  itemById: ReadonlyMap<string, Item>;
  lineByItemId: ReadonlyMap<string, StockTakeItem>;
}

/** The server's flag: a tolerance may let a difference pass. */
export const isDiscrepancy = (line: StockTakeItem | undefined): boolean =>
  line?.is_discrepancy === 1;

export type CountedRows = ReturnType<typeof countRows>;

/** The rows of a count the filters leave, in the order they are walked. */
export function countRows(
  t: TranslateFn,
  {
    allItemIds,
    showDiscrepancies,
    locationLevelFilter,
    shelfId,
    itemById,
    lineByItemId,
  }: CountRowsQuery,
) {
  const getItemById = (itemId: string) => itemById.get(itemId);
  const getStockTakeItem = (itemId: string) => lineByItemId.get(itemId);
  const filteredIds = showDiscrepancies
    ? allItemIds.filter((itemId) => isDiscrepancy(getStockTakeItem(itemId)))
    : allItemIds;

  const addedAt = (itemId: string) => getItemById(itemId)?.created_at ?? "";

  // One pass along the rack: coded items first (by code, then name), then uncoded
  // by name.
  const orderedIds = [...filteredIds].sort((a, b) => {
    const locA = getStockTakeItem(a)?.shelf_location ?? "";
    const locB = getStockTakeItem(b)?.shelf_location ?? "";
    const nameA = getItemById(a)?.name ?? getStockTakeItem(a)?.item_name ?? "";
    const nameB = getItemById(b)?.name ?? getStockTakeItem(b)?.item_name ?? "";
    const keyA = `${locA === "" ? "\uffff" : locA} ${nameA}`;
    const keyB = `${locB === "" ? "\uffff" : locB} ${nameB}`;
    // Twins in the order they came in, matching their numbers.
    return keyA.localeCompare(keyB) || addedAt(a).localeCompare(addedAt(b));
  });

  // Receipts into one place leave one record each, so same product, batch and
  // place rows are numbered by age. Over the whole count, so a filter does not
  // renumber them.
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
