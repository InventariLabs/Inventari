import { useMemo, useRef } from "react";
import { isNotFoundError } from "@/lib/errors";
import { useStorageItems } from "@/modules/shared/hooks/useStorages";
import { useStockTake } from "@/modules/stock_takes/hooks/useStockTakes";
import type { Item } from "@/types";

/** The live list of a place, whether the API answers an array or a page. */
function itemList(raw: Item[] | { items?: Item[] } | undefined): Item[] {
  return Array.isArray(raw) ? raw : (raw?.items ?? []);
}

/**
 * The count as the server holds it, with the counted place's products and the
 * look-ups by item id: every comparison of the sort and every drawn row asks for
 * both.
 */
export function useCountRecord(id: string | undefined) {
  const {
    data: stockTake,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockTake(id);
  // With sub-places: a parent count's rows stand there, and cards read expiry
  // from here.
  const inside = useStorageItems(stockTake?.location_id || "", true).data;
  const locationItems = useMemo(() => itemList(inside), [inside]);
  const lines = stockTake?.items;
  const itemById = useMemo(
    () => new Map(locationItems.map((item) => [item.id, item])),
    [locationItems],
  );
  const lineByItemId = useMemo(
    () =>
      new Map(
        (lines ?? []).flatMap((line) =>
          line.item_id ? [[line.item_id, line] as const] : [],
        ),
      ),
    [lines],
  );
  // Read after an await too, so always the newest.
  const latest = useRef({ lines, lineByItemId });
  latest.current = { lines, lineByItemId };

  return {
    query: {
      stockTake,
      isLoading,
      // Only a 404 says the count is gone; a 500 must not read as lost work.
      isNotFound: isNotFoundError(error),
      isError,
      error,
      refetch,
    },
    locationItems,
    itemById,
    lineByItemId,
    latest,
    getItemById: (itemId: string) => itemById.get(itemId),
    getStockTakeItem: (itemId: string) =>
      latest.current.lineByItemId.get(itemId),
  };
}

export type CountRecord = ReturnType<typeof useCountRecord>;
