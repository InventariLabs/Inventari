import { onlineManager } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useFormGuard } from "@/hooks/useFormGuard";
import { extractApiError } from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { reasonIsComplete } from "@/modules/shared/components/ReasonCodeField";
import { isMalformedCount } from "@/modules/stock_takes/countField";
import {
  countedAmount,
  decimalsAllowedBy,
  fitsUnitStep,
} from "@/modules/stock_takes/countingQuantity";
import type { CountRecord } from "@/modules/stock_takes/hooks/useCountRecord";
import {
  NO_REASON,
  type CountRows,
} from "@/modules/stock_takes/hooks/useCountRows";
import type {
  DraftReason,
  SavedDraftFields,
} from "@/modules/stock_takes/hooks/useCountingDrafts";
import {
  useAddStockTakeItem,
  useCountStockTakeItem,
  useRequestRecount,
} from "@/modules/stock_takes/hooks/useStockTakes";
import { recordMarks } from "@/modules/stock_takes/recordMarks";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import type { Item } from "@/types";

/**
 * Whether a saved count's refetch is still pending. It runs outside the chain of
 * saves, so the next save does not wait for it.
 */
function useSavesInFlight(
  refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>,
) {
  const [inFlight, setInFlight] = useState(0);
  const trackSave = <T>(saved: Promise<T>): Promise<T> => {
    setInFlight((count) => count + 1);
    void saved
      .then(() => refetch({ cancelRefetch: false }))
      .catch(() => {})
      .finally(() => setInFlight((count) => count - 1));
    return saved;
  };
  return { isSavingCounts: inFlight > 0, trackSave };
}

/**
 * The server's sentence, else one naming the row (product, shelf, batch,
 * expiry), as the toast outlives the card.
 */
function saveFailureMessage(
  t: TFunction,
  error: Error,
  line: StockTakeItem | undefined,
  item: Item | undefined,
): string {
  if (!line?.item_name) {
    return extractApiError(error, t("stock_takes:errors.saveFailed"));
  }
  const marks = [line.shelf_location, ...recordMarks(t, item, line)].filter(
    Boolean,
  );
  const name = marks.length
    ? `${line.item_name} (${marks.join(" • ")})`
    : line.item_name;
  return extractApiError(
    error,
    t("stock_takes:errors.saveFailedFor", { name }),
  );
}

/** A quantity finer than the row's unit, said in words; null when it fits. */
function unitRefusal(
  t: TFunction,
  line: StockTakeItem | undefined,
  quantity: number,
): string | null {
  // An opened package (record below one) may be typed as it stands.
  const allowOpenRemainder =
    line?.system_quantity != null &&
    Number(line.system_quantity) > 0 &&
    Number(line.system_quantity) < 1;
  if (fitsUnitStep(quantity, line?.uom_rounding, allowOpenRemainder)) {
    return null;
  }
  // The reader's word for the unit, not the symbol.
  const unit = unitLabel(t, line?.uom_symbol);
  const places = decimalsAllowedBy(line?.uom_rounding);
  return places === 0
    ? t("stock_takes:errors.unitIsWhole", { unit })
    : t("stock_takes:errors.unitDecimals", { unit, count: places });
}

/** The rows with what this screen has written laid over the server's. */
function withSavedDrafts(
  lines: StockTakeItem[],
  ...writes: Map<string, SavedDraftFields>[]
): StockTakeItem[] {
  return lines.map((line) => {
    const found = writes.flatMap(
      (written) => written.get(line.item_id ?? "") ?? [],
    );
    if (!line.item_id || found.length === 0) return line;
    const saved: SavedDraftFields = Object.assign({}, ...found);
    return {
      ...line,
      counted_quantity:
        saved.quantity !== undefined
          ? String(saved.quantity)
          : line.counted_quantity,
      notes: saved.notes !== undefined ? saved.notes || null : line.notes,
      discrepancy_reason_code:
        saved.reason !== undefined
          ? saved.reason.code || null
          : line.discrepancy_reason_code,
      discrepancy_reason:
        saved.reason !== undefined
          ? saved.reason.note.trim() || null
          : line.discrepancy_reason,
    };
  });
}

/**
 * Everything that writes counts: the queue the saves go through, the recount
 * request, the flush before closing, and the question on leaving unsaved rows.
 */
export function useCountSaving(
  id: string | undefined,
  record: CountRecord,
  rows: CountRows,
) {
  const { t } = useTranslation(["stock_takes"]);
  const { stockTake, refetch } = record.query;
  const { getItemById, getStockTakeItem, latest } = record;
  const {
    countedRef,
    notesRef,
    reasonsRef,
    dirtyRef,
    markRowSaved,
    setTriedToSave,
    setReasons,
    oneMoreThan,
  } = rows.drafts;
  const { saveErrorsRef, setRowSaveError, clearRowSaveError } = rows.errors;
  const { savedQuantityOf, isUnsavedAgainst, isUnsaved } = rows.reads;

  const inFlightSavesRef = useRef<
    Map<string, { key: string; promise: Promise<boolean> }>
  >(new Map());
  // Just-written values, until the next server snapshot, so finishing right after
  // a save sees them.
  const localSavedRef = useRef<Map<string, SavedDraftFields>>(new Map());
  const recordLocalSaved = (itemId: string, saved: SavedDraftFields) => {
    const previous = localSavedRef.current.get(itemId);
    localSavedRef.current.set(itemId, { ...previous, ...saved });
  };
  // A fresh snapshot replaces the local writes.
  useEffect(() => {
    const lines = stockTake?.items;
    if (!lines) return;
    for (const itemId of [...localSavedRef.current.keys()]) {
      if (lines.some((line) => line.item_id === itemId)) {
        localSavedRef.current.delete(itemId);
      }
    }
  }, [stockTake]);

  /** A write the server took: the fields it holds count as saved. */
  const acknowledge = (itemId: string, saved: SavedDraftFields) => {
    markRowSaved(itemId, saved);
    recordLocalSaved(itemId, saved);
  };

  const { isSavingCounts, trackSave } = useSavesInFlight(refetch);
  const countMutation = useCountStockTakeItem(id);
  const recountMutate = useRequestRecount(id).mutate;
  const surplusMutation = useAddStockTakeItem(id);
  // Saves go one at a time: the server keeps the last count to arrive, so
  // parallel scans could store the older one.
  const savesRef = useRef<Promise<void>>(Promise.resolve());
  // Surplus rows not yet in the stock take, so a repeat scan counts onto them.
  const createdLinesRef = useRef<Record<string, string>>({});

  /** Refused without asking the server: finer than the unit, or "other" with no note. */
  const isRefusedHere = (
    itemId: string,
    quantity: number,
    reason: DraftReason,
  ): boolean => {
    // Checked before the server does, while the counter is at the shelf.
    const message = unitRefusal(t, getStockTakeItem(itemId), quantity);
    if (message) {
      setRowSaveError(itemId, message);
      toast.error(message);
      return true;
    }

    // "Other" needs its note; refused here so the number stays in the box.
    if (reason.code !== "" && !reasonIsComplete(reason.code, reason.note)) {
      setTriedToSave((prev) => ({ ...prev, [itemId]: true }));
      toast.error(t("stock_takes:errors.reasonIncomplete"));
      return true;
    }
    return false;
  };

  /** Save one row — what its box holds, or the `text` a scan just put there. */
  const handleSaveItem = (
    itemId: string,
    text: string | undefined = countedRef.current[itemId],
    reason: DraftReason = reasonsRef.current[itemId] ?? NO_REASON,
    /** An answer about goods held for a document, sent with the number. */
    heldCounted?: boolean,
  ): Promise<boolean> => {
    // Listed items save via PATCH …/items/{StockTakeItem.id}/count; only outside
    // finds POST …/items.
    const line = getStockTakeItem(itemId);
    // An empty or unreadable box is no count; saving 0 would zero the stock on
    // completion.
    const quantity = countedAmount(text);
    if (quantity === null) return Promise.resolve(false);
    const itemNotes = notesRef.current[itemId] || "";
    const key = JSON.stringify([
      quantity,
      itemNotes,
      reason.code,
      reason.note,
      heldCounted,
    ]);
    const inFlight = inFlightSavesRef.current.get(itemId);
    if (inFlight && inFlight.key === key) return inFlight.promise;

    if (isRefusedHere(itemId, quantity, reason)) return Promise.resolve(false);
    const reasonFields = {
      discrepancy_reason_code: reason.code || null,
      discrepancy_reason: reason.note.trim() || null,
    };

    const write = async (): Promise<boolean> => {
      try {
        const lineId = line?.id ?? createdLinesRef.current[itemId];
        if (lineId) {
          await countMutation.mutateAsync({
            stockTakeItemId: lineId,
            quantity,
            notes: itemNotes,
            ...reasonFields,
            held_counted: heldCounted,
          });
        } else {
          const created = await surplusMutation.mutateAsync({
            itemId,
            quantity,
            notes: itemNotes,
          });
          createdLinesRef.current[itemId] = created.id;
        }
        acknowledge(itemId, { quantity, notes: itemNotes, reason });
        clearRowSaveError(itemId);
        return true;
      } catch (error) {
        const message = saveFailureMessage(
          t,
          error as Error,
          line,
          getItemById(itemId),
        );
        setRowSaveError(itemId, message);
        toast.error(message);
        return false;
      }
    };

    const run = savesRef.current.then(write, write);
    const promise = trackSave(run);
    savesRef.current = promise.then(() => undefined);
    inFlightSavesRef.current.set(itemId, { key, promise });
    void promise.finally(() => {
      if (inFlightSavesRef.current.get(itemId)?.promise === promise) {
        inFlightSavesRef.current.delete(itemId);
      }
    });
    return promise;
  };

  /** False for a box without a number or a local refusal; the server answers on the row. */
  const startSave = (itemId: string): boolean => {
    const quantity = countedAmount(countedRef.current[itemId]);
    if (quantity === null) return false;
    const saved =
      savedQuantityOf(itemId) !== null &&
      !isUnsaved(itemId) &&
      !saveErrorsRef.current[itemId];
    if (saved) return true;
    const reason = reasonsRef.current[itemId] ?? NO_REASON;
    if (isRefusedHere(itemId, quantity, reason)) return false;
    void handleSaveItem(itemId);
    return true;
  };

  const answerHeld = (itemId: string, heldCounted: boolean) => {
    void handleSaveItem(itemId, undefined, undefined, heldCounted);
  };

  /** A scan: one more on the row, saved without a press of its Save. */
  const countOneMore = (itemId: string) => {
    // A box that cannot be read keeps its text: one more of it would save a 1.
    if (isMalformedCount(countedRef.current[itemId] ?? "")) return;
    const next = oneMoreThan(itemId);
    rows.edit.handleQuantityChange(itemId, next);
    void handleSaveItem(itemId, next);
  };

  /** Saved at once if the number is; "other" waits for its note, a typed number for its save. */
  const handleReasonChange = (itemId: string, reason: DraftReason) => {
    clearRowSaveError(itemId);
    const previous = reasonsRef.current[itemId] ?? NO_REASON;
    setReasons((prev) => ({ ...prev, [itemId]: reason }));
    const picked = reason.code !== previous.code;
    if (
      picked &&
      reasonIsComplete(reason.code, reason.note) &&
      countedAmount(countedRef.current[itemId]) === savedQuantityOf(itemId)
    ) {
      void handleSaveItem(itemId, countedRef.current[itemId], reason);
    }
  };

  /** Send one row back to be counted again — the row keeps its number. */
  const handleRequestRecount = (itemId: string) => {
    const line = getStockTakeItem(itemId);
    if (!line) return;
    recountMutate({ stockTakeItemId: line.id });
  };

  /** Reports the first of these rows still refused, if any. */
  const refusedAmong = (ids: Set<string>): boolean => {
    const failed = [...ids].find((id) => saveErrorsRef.current[id]);
    if (failed === undefined) return false;
    toast.error(saveErrorsRef.current[failed]);
    return true;
  };

  /**
   * Saves every edited row with a number. Returns the rows with those applied and
   * how many edited ones have none (note only, emptied, malformed), which the
   * caller must warn about or refuse.
   */
  const flushPending = async (
    itemIds?: string[],
  ): Promise<{ lines: StockTakeItem[]; pending: number } | null> => {
    const lines = latest.current.lines ?? [];
    const lineAtStart = latest.current.lineByItemId;
    const ids = new Set<string>(itemIds ?? []);
    if (!itemIds) {
      for (const [itemId, fields] of Object.entries(dirtyRef.current)) {
        if (fields.quantity || fields.note || fields.reason) ids.add(itemId);
      }
      for (const id of Object.keys(saveErrorsRef.current)) ids.add(id);
    }
    if (refusedAmong(ids)) return null;
    let ok = true;
    let pending = 0;
    const savedInFlush = new Map<string, SavedDraftFields>();
    for (const itemId of ids) {
      if (!isUnsavedAgainst(itemId, lineAtStart.get(itemId))) continue;
      const text = countedRef.current[itemId] ?? "";
      const quantity = countedAmount(text);
      if (quantity === null) {
        pending += 1;
        continue;
      }
      const reason = reasonsRef.current[itemId] ?? NO_REASON;
      const itemNotes = notesRef.current[itemId] || "";
      const saved = await handleSaveItem(itemId, text, reason);
      if (!saved) ok = false;
      else savedInFlush.set(itemId, { quantity, notes: itemNotes, reason });
    }
    await savesRef.current;
    if (!ok || refusedAmong(ids)) return null;
    return {
      lines: withSavedDrafts(
        latest.current.lines ?? lines,
        localSavedRef.current,
        savedInFlush,
      ),
      pending,
    };
  };

  // Unsaved counts guard navigation. Pressing an exit blurs the box and saves it,
  // so wait for that; offline the save is parked, so still unsaved.
  const unsavedCount = rows.allItemIds.filter(isUnsaved).length;
  useFormGuard(unsavedCount > 0, t("stock_takes:form.guardName"), async () => {
    if (onlineManager.isOnline()) await savesRef.current;
    return Object.keys(countedRef.current).some(isUnsaved);
  });

  return {
    actions: {
      handleSaveItem,
      startSave,
      answerHeld,
      countOneMore,
      handleReasonChange,
      handleRequestRecount,
    },
    /** What the shelf count writes through, to keep one queue of saves. */
    queue: {
      surplusMutation,
      countMutation,
      savesRef,
      trackSave,
      createdLinesRef,
    },
    flushPending,
    acknowledge,
    unsavedCount,
    isSavingCounts,
  };
}
