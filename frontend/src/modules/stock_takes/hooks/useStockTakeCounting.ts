import { useState } from "react";
import { useConfirm } from "@/hooks/useConfirm";
import { countTotals } from "@/modules/stock_takes/countTotals";
import { useCountAdding } from "@/modules/stock_takes/hooks/useCountAdding";
import { useCountEnding } from "@/modules/stock_takes/hooks/useCountEnding";
import { useCountRecord } from "@/modules/stock_takes/hooks/useCountRecord";
import { useCountRows } from "@/modules/stock_takes/hooks/useCountRows";
import { useCountSaving } from "@/modules/stock_takes/hooks/useCountSaving";
import { useCountSearch } from "@/modules/stock_takes/hooks/useCountSearch";
import { useShelfCounting } from "@/modules/stock_takes/hooks/useShelfCounting";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";

/** Distinct first segments of shelf codes, for the location-level filter. */
function shelfLevels(items: StockTakeItem[] | undefined): string[] {
  return [
    ...new Set(
      (items ?? [])
        .map((item) => item.shelf_location?.split("-")[0])
        .filter((level): level is string => Boolean(level)),
    ),
  ].sort();
}

/** Which rows the list shows. */
function useCountFilters(lines: StockTakeItem[] | undefined) {
  const [showDiscrepancies, setShowDiscrepancies] = useState(false);
  const [locationLevelFilter, setLocationLevelFilter] = useState("");
  return {
    showDiscrepancies,
    setShowDiscrepancies,
    locationLevelFilter,
    setLocationLevelFilter,
    locationLevels: shelfLevels(lines),
  };
}

/**
 * The counting screen's state, grouped by what changes together, so that a part
 * of the screen takes the group it uses.
 */
export function useStockTakeCounting(id: string | undefined) {
  const record = useCountRecord(id);
  const { stockTake } = record.query;
  const rows = useCountRows(record);
  const saving = useCountSaving(id, record, rows);
  const { confirm, confirmDialogProps } = useConfirm();
  const filters = useCountFilters(stockTake?.items);

  // Progress counts listed items only; surpluses have their own counter.
  const listedItemIds = new Set(
    (stockTake?.items ?? [])
      .map((item) => item.item_id)
      .filter((itemId): itemId is string => Boolean(itemId)),
  );
  const search = useCountSearch(
    stockTake?.location_id,
    listedItemIds,
    record.locationItems,
  );
  const clearSearch = () => search.setSearchQuery("");

  const shelfCounting = useShelfCounting({
    ...saving.queue,
    stockTake,
    confirm,
    flushPending: saving.flushPending,
    onSaveError: rows.errors.setRowSaveError,
    onSaveSuccess: (itemId, savedQuantity) => {
      rows.errors.clearRowSaveError(itemId);
      if (savedQuantity !== undefined) {
        saving.acknowledge(itemId, { quantity: savedQuantity });
      }
    },
    handleQuantityChange: rows.edit.handleQuantityChange,
    oneMoreThan: rows.drafts.oneMoreThan,
    onDone: clearSearch,
  });

  const adding = useCountAdding({
    stockTake,
    refetch: record.query.refetch,
    surplusMutation: saving.queue.surplusMutation,
    getStockTakeItem: record.getStockTakeItem,
    addEmptyRow: rows.drafts.addEmptyRow,
    dropUntouchedRow: rows.drafts.dropUntouchedRow,
    addOne: rows.edit.handleQuantityStep,
    clearSearch,
  });

  const ending = useCountEnding(id, stockTake, {
    confirm,
    unsavedCount: saving.unsavedCount,
    flushPending: saving.flushPending,
  });

  return {
    record: record.query,
    /** What each row holds and reads as. */
    drafts: {
      countedQuantities: rows.drafts.countedQuantities,
      notes: rows.drafts.notes,
      reasons: rows.drafts.reasons,
      triedToSave: rows.drafts.triedToSave,
      saveErrors: rows.errors.saveErrors,
      allItemIds: rows.allItemIds,
      itemById: record.itemById,
      lineByItemId: record.lineByItemId,
      getItemById: record.getItemById,
      getStockTakeItem: record.getStockTakeItem,
      getDiscrepancyType: rows.reads.getDiscrepancyType,
      hasDiscrepancy: rows.reads.hasDiscrepancy,
      isUnsaved: rows.reads.isUnsaved,
      isUncounted: rows.reads.isUncounted,
    },
    actions: {
      ...rows.edit,
      ...saving.actions,
      setNotes: rows.drafts.setNotes,
    },
    search,
    adding,
    filters,
    totals: {
      ...countTotals(stockTake, {
        countedQuantities: rows.drafts.countedQuantities,
        allItemIds: rows.allItemIds,
        listedItemIds,
        locationItems: record.locationItems,
      }),
      unsavedCount: saving.unsavedCount,
      // A shelf close is a write the completion must not overtake either.
      isSavingCounts: saving.isSavingCounts || shelfCounting.isClosing,
    },
    ending: { ...ending, confirmDialogProps },
    shelfCounting,
  };
}
