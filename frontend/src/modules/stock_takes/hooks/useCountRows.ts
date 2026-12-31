import { useMemo, useRef, useState } from "react";
import { useRecordOnPhone } from "@/module-sdk";
import { accountedCount, isOut } from "@/modules/stock_takes/countField";
import { isDiscrepancy } from "@/modules/stock_takes/countRows";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import type { CountRecord } from "@/modules/stock_takes/hooks/useCountRecord";
import {
  useCountingDrafts,
  type DraftReason,
} from "@/modules/stock_takes/hooks/useCountingDrafts";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { toAmount } from "@/utils/formatters";

export const NO_REASON: DraftReason = { code: "", note: "" };

/** The same array until a row joins or leaves, so typing does not reorder. */
function useRowIds(byItemId: Record<string, string>): string[] {
  const joined = Object.keys(byItemId).join("\n");
  return useMemo(() => (joined ? joined.split("\n") : []), [joined]);
}

function quantityDiffers(
  text: string | undefined,
  line: StockTakeItem | undefined,
): boolean {
  const draft = countedAmount(text);
  const saved = toAmount(line?.counted_quantity);
  if (draft !== saved) return true;
  if (draft === null) {
    const raw = (text ?? "").trim();
    const savedRaw =
      line?.counted_quantity == null
        ? ""
        : String(line.counted_quantity).trim();
    return raw !== savedRaw;
  }
  return false;
}

/** A row's refusals, by item: set by a failed save, gone at the next edit. */
function useSaveErrors() {
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const saveErrorsRef = useRef<Record<string, string>>({});

  const setRowSaveError = (itemId: string, message: string | null) => {
    const next = { ...saveErrorsRef.current };
    if (message) next[itemId] = message;
    else delete next[itemId];
    saveErrorsRef.current = next;
    setSaveErrors(next);
  };

  const clearRowSaveError = (itemId: string) => {
    if (!saveErrorsRef.current[itemId]) return;
    setRowSaveError(itemId, null);
  };

  return { saveErrors, saveErrorsRef, setRowSaveError, clearRowSaveError };
}

/**
 * The rows as they stand on this screen: what is typed and not yet saved, why a
 * save was refused, and what each row therefore reads as.
 */
export function useCountRows({ query, getStockTakeItem }: CountRecord) {
  // Unsaved input only; counts and summaries read the stock take's rows.
  const drafts = useCountingDrafts(query.stockTake, useRecordOnPhone());
  const errors = useSaveErrors();
  const { countedRef, notesRef, reasonsRef, dirtyRef, setNotes } = drafts;
  const { clearRowSaveError } = errors;

  const handleQuantityChange = (itemId: string, text: string) => {
    clearRowSaveError(itemId);
    drafts.handleQuantityChange(itemId, text);
  };

  const handleQuantityStep = (itemId: string, delta: number) => {
    clearRowSaveError(itemId);
    drafts.handleQuantityStep(itemId, delta);
  };

  const handleNoteChange = (itemId: string, value: string) => {
    clearRowSaveError(itemId);
    setNotes((prev) => ({ ...prev, [itemId]: value }));
  };

  const savedQuantityOf = (itemId: string): number | null =>
    toAmount(getStockTakeItem(itemId)?.counted_quantity);

  const isUnsavedAgainst = (
    itemId: string,
    line: StockTakeItem | undefined,
  ): boolean => {
    const dirty = dirtyRef.current[itemId];
    if (!dirty) return false;
    const reason = reasonsRef.current[itemId] ?? NO_REASON;
    if (dirty.quantity && quantityDiffers(countedRef.current[itemId], line)) {
      return true;
    }
    if (
      dirty.note &&
      (notesRef.current[itemId] ?? "") !== (line?.notes ?? "")
    ) {
      return true;
    }
    if (
      dirty.reason &&
      (reason.code !== (line?.discrepancy_reason_code ?? "") ||
        reason.note.trim() !== (line?.discrepancy_reason ?? ""))
    ) {
      return true;
    }
    return false;
  };

  const isUnsaved = (itemId: string): boolean =>
    isUnsavedAgainst(itemId, getStockTakeItem(itemId));

  /** No count saved or typed, and not an asset that is out. */
  const isUncounted = (itemId: string): boolean =>
    !isOut(getStockTakeItem(itemId)) &&
    savedQuantityOf(itemId) === null &&
    countedAmount(countedRef.current[itemId]) === null;

  // The server decides discrepancy (a stock take may have a tolerance); "counted
  // != system" here would disagree with the report.
  const hasDiscrepancy = (itemId: string): boolean =>
    isDiscrepancy(getStockTakeItem(itemId));

  // The flag says whether it counts; the numbers say which way.
  const getDiscrepancyType = (itemId: string): "missing" | "surplus" | null => {
    const stockTakeItem = getStockTakeItem(itemId);
    if (!hasDiscrepancy(itemId)) return null;
    if (!stockTakeItem || stockTakeItem.system_quantity === null) return null;
    const counted = savedQuantityOf(itemId);
    if (counted == null) return null;
    // A unit found away from its location is flagged even when numbers agree:
    // nothing of it was expected here, as the report says.
    if (stockTakeItem.expected_location_id) return "surplus";
    const system = Number(stockTakeItem.system_quantity);
    const accounted = accountedCount(counted, stockTakeItem);
    if (accounted < system) return "missing";
    if (accounted > system) return "surplus";
    return null;
  };

  const allItemIds = useRowIds(drafts.countedQuantities);

  return {
    drafts,
    errors,
    edit: { handleQuantityChange, handleQuantityStep, handleNoteChange },
    reads: {
      savedQuantityOf,
      isUnsavedAgainst,
      isUnsaved,
      isUncounted,
      hasDiscrepancy,
      getDiscrepancyType,
    },
    allItemIds,
  };
}

export type CountRows = ReturnType<typeof useCountRows>;
