import { onlineManager } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toAmount } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  useStockTake,
  useAddStockTakeItem,
  useCountStockTakeItem,
  useCancelStockTake,
  useDeleteStockTake,
  useRequestRecount,
} from "@/modules/stock_takes/hooks/useStockTakes";
import { useCompleteStockTakeFlow } from "@/modules/stock_takes/hooks/useCompleteStockTakeFlow";
import { useStorageItems } from "@/modules/shared/hooks/useStorages";
import { useCreateItem, useItemSearch } from "@/modules/inventory/moduleApi";
import type { Item } from "@/types";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { toast } from "sonner";
import { useConfirm } from "@/hooks/useConfirm";
import { reasonIsComplete } from "@/modules/shared/components/ReasonCodeField";
import { recordMarks } from "@/modules/stock_takes/recordMarks";
import { isDiscrepancy } from "@/modules/stock_takes/countRows";
import {
  useCountingDrafts,
  type DraftReason,
  type SavedDraftFields,
} from "@/modules/stock_takes/hooks/useCountingDrafts";
import { useShelfCounting } from "@/modules/stock_takes/hooks/useShelfCounting";
import {
  countedAmount,
  decimalsAllowedBy,
  fitsUnitStep,
} from "@/modules/stock_takes/countingQuantity";
import {
  accountedCount,
  isMalformedCount,
  isOut,
} from "@/modules/stock_takes/countField";
import { useRecordOnPhone } from "@/module-sdk";
import { useFormGuard } from "@/hooks/useFormGuard";
import { extractApiError, isNotFoundError } from "@/lib/errors";

/**
 * This count's hits first, the rest of the organization after. The place's hits
 * come from a search scoped to it, as the organization's page is cut off.
 */
function splitByPlace(
  hereHits: Item[],
  orgHits: Item[],
  hereItemIds: Set<string>,
): [Item[], Item[]] {
  const here = [...hereHits];
  const seen = new Set(here.map((item) => item.id));
  const elsewhere: Item[] = [];
  for (const item of orgHits) {
    if (seen.has(item.id)) continue;
    if (hereItemIds.has(item.id)) {
      here.push(item);
    } else {
      elsewhere.push(item);
    }
    seen.add(item.id);
  }
  return [here, elsewhere];
}

/**
 * Searches the counted place on its own (the organization's page is cut by
 * creation date). A failed half reads as a failed search, never as "nothing
 * here".
 */
function useCountSearch(
  query: string,
  locationId: string | undefined,
  listedItemIds: Set<string>,
  locationItems: Item[],
): [Item[], Item[], "failed" | "missed" | null] {
  // "Here": the count's list plus everything in the counted place and below.
  const hereItemIds = new Set(listedItemIds);
  for (const item of locationItems) hereItemIds.add(item.id);
  const {
    data: hereResults,
    isError: hereFailed,
    isFetching: hereFetching,
  } = useItemSearch(query, locationId);
  const {
    data: orgResults,
    isError: orgFailed,
    isFetching: orgFetching,
  } = useItemSearch(query);
  const [here, elsewhere] = splitByPlace(
    hereResults?.items ?? [],
    orgResults?.items ?? [],
    hereItemIds,
  );
  if (hereFailed || orgFailed) return [here, elsewhere, "failed"];
  // Both halves answered, so empty is a miss.
  const settled =
    hereResults !== undefined &&
    orgResults !== undefined &&
    !hereFetching &&
    !orgFetching;
  const missed = settled && here.length + elsewhere.length === 0;
  return [here, elsewhere, missed ? "missed" : null];
}

/** The live list of a place, whether the API answers an array or a page. */
function itemList(raw: Item[] | { items?: Item[] } | undefined): Item[] {
  return Array.isArray(raw) ? raw : (raw?.items ?? []);
}

/** Includes sub-places: a parent count's rows stand there, and cards read expiry from here. */
function useItemsInside(locationId: string | undefined) {
  return useStorageItems(locationId || "", true).data;
}

/** The "new product" form's boxes. */
function useNewItemDraft() {
  const [newItemName, setNewItemName] = useState("");
  const [newItemBarcode, setNewItemBarcode] = useState("");
  const [newItemQuantity, setNewItemQuantity] = useState(1);
  const [newItemCategoryId, setNewItemCategoryId] = useState("");
  const [newItemUomId, setNewItemUomId] = useState("");
  return {
    newItemName,
    setNewItemName,
    newItemBarcode,
    setNewItemBarcode,
    newItemQuantity,
    setNewItemQuantity,
    newItemCategoryId,
    setNewItemCategoryId,
    newItemUomId,
    setNewItemUomId,
    /** Empty again once the product is created — category and unit stay. */
    reset: () => {
      setNewItemName("");
      setNewItemBarcode("");
      setNewItemQuantity(1);
    },
  };
}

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

const NO_REASON: DraftReason = { code: "", note: "" };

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

/**
 * The products inside the counted place and the count's rows by item id: every
 * comparison of the sort and every drawn row asks for both.
 */
function useRecordsById(
  inside: Item[] | { items?: Item[] } | undefined,
  stockTake: { items?: StockTakeItem[] } | undefined,
) {
  const lines = stockTake?.items;
  const itemById = useMemo(
    () => new Map(itemList(inside).map((item) => [item.id, item])),
    [inside],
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
  return { itemById, lineByItemId };
}

/** The same array until a row joins or leaves, so typing does not reorder. */
function useRowIds(byItemId: Record<string, string>): string[] {
  const joined = Object.keys(byItemId).join("\n");
  return useMemo(() => (joined ? joined.split("\n") : []), [joined]);
}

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

export function useStockTakeCounting(id: string | undefined) {
  const { t } = useTranslation(["stock_takes"]);
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [showDiscrepancies, setShowDiscrepancies] = useState(false);
  const [isAddingNewItem, setIsAddingNewItem] = useState(false);
  const newItemDraft = useNewItemDraft();
  const [locationLevelFilter, setLocationLevelFilter] = useState("");
  const { confirm, confirmDialogProps } = useConfirm();

  const {
    data: stockTake,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockTake(id);
  const itemsInside = useItemsInside(stockTake?.location_id);

  // Unsaved input only; counts and summaries read the stock take's rows.
  const {
    countedQuantities,
    setCountedQuantities,
    countedRef,
    notes,
    setNotes,
    notesRef,
    reasons,
    setReasons,
    reasonsRef,
    dirtyRef,
    markRowSaved,
    triedToSave,
    setTriedToSave,
    handleQuantityChange: applyQuantityChange,
    handleQuantityStep: applyQuantityStep,
    oneMoreThan,
  } = useCountingDrafts(stockTake, useRecordOnPhone());

  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const saveErrorsRef = useRef<Record<string, string>>({});
  const latestLinesRef = useRef<StockTakeItem[] | undefined>(undefined);
  latestLinesRef.current = stockTake?.items;
  const { itemById, lineByItemId } = useRecordsById(itemsInside, stockTake);
  // Read after an await too, so always the newest.
  const latestLineByItemIdRef = useRef(lineByItemId);
  latestLineByItemIdRef.current = lineByItemId;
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

  const handleQuantityChange = (itemId: string, text: string) => {
    clearRowSaveError(itemId);
    applyQuantityChange(itemId, text);
  };

  const handleQuantityStep = (itemId: string, delta: number) => {
    clearRowSaveError(itemId);
    applyQuantityStep(itemId, delta);
  };

  const handleNoteChange = (itemId: string, value: string) => {
    clearRowSaveError(itemId);
    setNotes((prev) => ({ ...prev, [itemId]: value }));
  };

  const { isSavingCounts, trackSave } = useSavesInFlight(refetch);
  const countMutation = useCountStockTakeItem(id);
  const recountMutation = useRequestRecount(id);
  const recountMutate = recountMutation.mutate;
  const surplusMutation = useAddStockTakeItem(id);
  const cancelMutation = useCancelStockTake();
  const createItemMutation = useCreateItem();
  // Stable for useCallback deps; the result objects change every render.
  const cancelMutate = cancelMutation.mutate;
  // Saves go one at a time: the server keeps the last count to arrive, so
  // parallel scans could store the older one.
  const savesRef = useRef<Promise<void>>(Promise.resolve());
  // Surplus rows not yet in the stock take, so a repeat scan counts onto them.
  const createdLinesRef = useRef<Record<string, string>>({});

  const getItemById = (itemId: string): Item | undefined =>
    itemById.get(itemId);

  const getStockTakeItem = (itemId: string): StockTakeItem | undefined =>
    latestLineByItemIdRef.current.get(itemId);

  const savedQuantityOf = (itemId: string): number | null =>
    toAmount(getStockTakeItem(itemId)?.counted_quantity);

  const quantityDiffers = (
    text: string | undefined,
    line: StockTakeItem | undefined,
  ): boolean => {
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
  };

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

  const handleAddItem = (item: Item) => {
    if (!item.id) return;
    const existingItem = stockTake?.items?.find((i) => i.item_id === item.id);
    if (existingItem) {
      handleQuantityStep(item.id, 1);
    } else {
      // A find joins with an empty box: a prefilled 1 would be a count nobody made.
      setCountedQuantities((prev) =>
        prev[item.id] === undefined ? { ...prev, [item.id]: "" } : prev,
      );
      surplusMutation.mutate({ itemId: item.id });
    }
    setSearchQuery("");
    setIsAddingNewItem(false);
  };

  const handleAddNewItem = (payload: {
    name: string;
    barcode: string;
    quantity: number;
    categoryId?: string;
    uomId?: string;
  }) => {
    // Create the product in the counted location, then add it as a surplus.
    if (!payload.name.trim() || !stockTake?.location_id) return;
    createItemMutation.mutate(
      {
        name: payload.name.trim(),
        barcode: payload.barcode.trim() || undefined,
        // Created empty: the surplus row holds the count and posts it at close. With
        // quantity, a cancelled count would leave stock, and the correction would have
        // no line.
        quantity: 0,
        category_id: payload.categoryId || undefined,
        uom_id: payload.uomId || undefined,
        // An explicit "no": no template to contradict.
        unit_confirmed_over_template: false,
        location_id: stockTake.location_id,
      },
      {
        onSuccess: (created) => {
          surplusMutation.mutate({
            itemId: created.id,
            quantity: payload.quantity,
          });
          setSearchQuery("");
          setIsAddingNewItem(false);
          newItemDraft.reset();
        },
      },
    );
  };

  /** Refused without asking the server: finer than the unit, or "other" with no note. */
  const isRefusedHere = (
    itemId: string,
    quantity: number,
    reason: DraftReason,
  ): boolean => {
    const line = getStockTakeItem(itemId);
    // Checked before the server does, while the counter is at the shelf. An opened
    // package (record below one) may be typed as it stands.
    const allowOpenRemainder =
      line?.system_quantity != null &&
      Number(line.system_quantity) > 0 &&
      Number(line.system_quantity) < 1;
    if (!fitsUnitStep(quantity, line?.uom_rounding, allowOpenRemainder)) {
      // The reader's word for the unit, not the symbol.
      const unit = unitLabel(t, line?.uom_symbol);
      const places = decimalsAllowedBy(line?.uom_rounding);
      const message =
        places === 0
          ? t("stock_takes:errors.unitIsWhole", { unit })
          : t("stock_takes:errors.unitDecimals", { unit, count: places });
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
        markRowSaved(itemId, { quantity, notes: itemNotes, reason });
        recordLocalSaved(itemId, { quantity, notes: itemNotes, reason });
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

  /** No count saved or typed, and not an asset that is out. */
  const isUncounted = (itemId: string): boolean =>
    !isOut(getStockTakeItem(itemId)) &&
    savedQuantityOf(itemId) === null &&
    countedAmount(countedRef.current[itemId]) === null;

  const applySavedDrafts = (
    lines: StockTakeItem[],
    savedInFlush: Map<string, SavedDraftFields> = new Map(),
  ): StockTakeItem[] =>
    lines.map((line) => {
      if (!line.item_id) return line;
      const local = localSavedRef.current.get(line.item_id);
      const flushed = savedInFlush.get(line.item_id);
      const saved: SavedDraftFields | undefined =
        local || flushed ? { ...local, ...flushed } : undefined;
      if (!saved) return line;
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

  /**
   * Saves every edited row with a number. Returns the rows with those applied and
   * how many edited ones have none (note only, emptied, malformed), which the
   * caller must warn about or refuse.
   */
  const flushPending = async (
    itemIds?: string[],
  ): Promise<{ lines: StockTakeItem[]; pending: number } | null> => {
    const lines = latestLinesRef.current ?? [];
    const lineAtStart = latestLineByItemIdRef.current;
    const ids = new Set<string>(itemIds ?? []);
    if (!itemIds) {
      for (const [itemId, fields] of Object.entries(dirtyRef.current)) {
        if (fields.quantity || fields.note || fields.reason) ids.add(itemId);
      }
      for (const id of Object.keys(saveErrorsRef.current)) ids.add(id);
    }
    const failed = [...ids].filter((id) => saveErrorsRef.current[id]);
    if (failed.length > 0) {
      const message = saveErrorsRef.current[failed[0]];
      if (message) toast.error(message);
      return null;
    }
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
    if (!ok) return null;
    const failedAfter = [...ids].filter((id) => saveErrorsRef.current[id]);
    if (failedAfter.length > 0) {
      const message = saveErrorsRef.current[failedAfter[0]];
      if (message) toast.error(message);
      return null;
    }
    return {
      lines: applySavedDrafts(latestLinesRef.current ?? lines, savedInFlush),
      pending,
    };
  };

  const shelfCounting = useShelfCounting({
    stockTake,
    confirm,
    flushPending,
    onSaveError: setRowSaveError,
    onSaveSuccess: (itemId, savedQuantity) => {
      clearRowSaveError(itemId);
      if (savedQuantity !== undefined) {
        markRowSaved(itemId, { quantity: savedQuantity });
        recordLocalSaved(itemId, { quantity: savedQuantity });
      }
    },
    surplusMutation,
    countMutation,
    savesRef,
    trackSave,
    createdLinesRef,
    handleQuantityChange,
    oneMoreThan,
    onDone: () => setSearchQuery(""),
  });

  /** A scan: one more on the row, saved without a press of its Save. */
  const countOneMore = (itemId: string) => {
    // A box that cannot be read keeps its text: one more of it would save a 1.
    if (isMalformedCount(countedRef.current[itemId] ?? "")) return;
    const next = oneMoreThan(itemId);
    handleQuantityChange(itemId, next);
    void handleSaveItem(itemId, next);
  };

  /** Send one row back to be counted again — the row keeps its number. */
  const handleRequestRecount = (itemId: string) => {
    const line = getStockTakeItem(itemId);
    if (!line) return;
    recountMutate({ stockTakeItemId: line.id });
  };

  const handleCancel = useCallback(async () => {
    if (
      await confirm({
        title: t("confirm.cancel.title"),
        message: t("confirm.cancel.message"),
        variant: "danger",
        confirmLabel: t("confirm.cancel.confirmLabel"),
        cancelLabel: t("confirm.cancel.cancelLabel"),
      })
    ) {
      cancelMutate(id!, {
        onSuccess: () => navigate("/inventory/stock-takes"),
      });
    }
  }, [confirm, cancelMutate, navigate, id, t]);

  const { mutate: deleteMutate } = useDeleteStockTake();
  const handleDelete = useCallback(async () => {
    if (
      await confirm({
        title: t("common:actions.delete"),
        message: t("confirmDelete"),
        variant: "danger",
        confirmLabel: t("common:actions.delete"),
      })
    ) {
      deleteMutate(id!, {
        onSuccess: () => navigate("/inventory/stock-takes"),
      });
    }
  }, [confirm, deleteMutate, navigate, id, t]);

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

  const allItemIds = useRowIds(countedQuantities);
  // Progress counts listed items only; surpluses have their own counter.
  const listedItemIds = new Set(
    (stockTake?.items ?? [])
      .map((item) => item.item_id)
      .filter((itemId): itemId is string => Boolean(itemId)),
  );
  // In the place or below but not in the snapshot.
  const locationItems = itemList(itemsInside);
  const outsideItems = locationItems.filter(
    (item) => !listedItemIds.has(item.id),
  );
  const surplusItemIds = allItemIds.filter((id) => !listedItemIds.has(id));
  const [searchHere, searchElsewhere, searchNote] = useCountSearch(
    searchQuery,
    stockTake?.location_id,
    listedItemIds,
    locationItems,
  );
  // Saved rows only, the server's `counted_items_count`: a typed number is lost
  // on leaving.
  const countedCount = (stockTake?.items ?? []).filter(
    (item) => item.counted_quantity != null,
  ).length;
  // Surpluses count what is typed: saved ones join the rows above.
  const surplusCount = surplusItemIds.filter(
    (itemId) => countedAmount(countedQuantities[itemId]) !== null,
  ).length;
  const locationLevels = shelfLevels(stockTake?.items);
  const rowCount = stockTake?.items_count || 0;
  // An asset that is out is not waiting to be counted.
  const totalCount =
    rowCount -
    (stockTake?.items ?? []).filter(
      (item) => isOut(item) && item.counted_quantity == null,
    ).length;
  const progress = totalCount > 0 ? (countedCount / totalCount) * 100 : 0;
  // The same number the server publishes as `discrepancies_count`.
  const discrepanciesCount =
    stockTake?.items?.filter((item) => item.is_discrepancy === 1).length || 0;
  const unsavedCount = allItemIds.filter(isUnsaved).length;

  // Unsaved counts guard navigation. Pressing an exit blurs the box and saves it,
  // so wait for that; offline the save is parked, so still unsaved.
  useFormGuard(unsavedCount > 0, t("stock_takes:form.guardName"), async () => {
    if (onlineManager.isOnline()) await savesRef.current;
    return Object.keys(countedRef.current).some(isUnsaved);
  });

  // Here, not with the other mutations: finishing saves pending rows first.
  const { handleComplete, completeMutation } = useCompleteStockTakeFlow(
    id,
    stockTake?.items,
    confirm,
    unsavedCount,
    stockTake?.require_full_count ?? false,
    flushPending,
  );

  return {
    stockTake,
    isLoading,
    // Only a 404 says the count is gone; a 500 must not read as lost work.
    isNotFound: isNotFoundError(error),
    isError,
    error,
    refetch,
    searchQuery,
    setSearchQuery,
    showDiscrepancies,
    setShowDiscrepancies,
    isAddingNewItem,
    setIsAddingNewItem,
    ...newItemDraft,
    createItemMutation,
    locationLevelFilter,
    setLocationLevelFilter,
    locationLevels,
    countedQuantities,
    notes,
    setNotes,
    handleNoteChange,
    reasons,
    saveErrors,
    handleReasonChange,
    triedToSave,
    countMutation,
    completeMutation,
    // A shelf close is a write the completion must not overtake either.
    isSavingCounts: isSavingCounts || shelfCounting.isClosing,
    handleQuantityChange,
    handleQuantityStep,
    handleAddItem,
    handleAddNewItem,
    handleSaveItem,
    answerHeld,
    startSave,
    isUncounted,
    countOneMore,
    shelfCounting,
    handleRequestRecount,
    handleComplete,
    handleCancel,
    handleDelete,
    itemById,
    lineByItemId,
    getItemById,
    getStockTakeItem,
    hasDiscrepancy,
    getDiscrepancyType,
    isUnsaved,
    allItemIds,
    outsideItems,
    countedCount,
    surplusCount,
    totalCount,
    rowCount,
    progress,
    discrepanciesCount,
    unsavedCount,
    confirmDialogProps,
    searchHere,
    searchElsewhere,
    searchNote,
  };
}
