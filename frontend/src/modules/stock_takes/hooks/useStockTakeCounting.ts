import { onlineManager } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState, useCallback, useEffect, useRef } from "react";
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
import { accountedCount, isOut } from "@/modules/stock_takes/countField";
import { useRecordOnPhone } from "@/module-sdk";
import { useFormGuard } from "@/hooks/useFormGuard";
import { extractApiError, isNotFoundError } from "@/lib/errors";

/**
 * The search asks the whole organization, but a counter at a shelf means
 * what is on it: the hits of this count — on its list or in its place —
 * come first, the rest of the organization after them.
 *
 * The place's own matches arrive from a search scoped to it, because the
 * organization's page is cut before this function sees it: a shelf holding
 * one matching record can fall behind a hundred matches elsewhere and never
 * reach the "here" group at all.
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
 * The count's search: what stands in the counted place first, the rest of the
 * organization after it.
 *
 * The place is asked on its own because the organization's page is cut by
 * creation date — a record standing here can sit behind a hundred matches
 * elsewhere and never reach the first group. A failed half is said as a
 * failed search: silence about the place would read as "nothing is here",
 * the one answer this grouping exists to avoid.
 */
function useCountSearch(
  query: string,
  locationId: string | undefined,
  listedItemIds: Set<string>,
  locationItems: Item[],
): [Item[], Item[], "failed" | "missed" | null] {
  // "Here" is the count's own list plus everything standing in the counted
  // place and below it — the count claims the location and its descendants.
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
  // Both halves have answered this query, so an empty list is a miss and not
  // a slow answer.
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

/** The products of the counted place and of every place below it. A parent
 * count's rows stand on its sub-places, and the cards read a record's expiry
 * from here. */
function useItemsInside(locationId: string | undefined) {
  return useStorageItems(locationId || "", true).data;
}

/** The boxes of the "new product" form: what a counter types for goods the
 *  organization has no record of yet. */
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
 * Whether a save is still on its way back to the screen.
 *
 * The read after each write keeps the cards in step with the server; it stays
 * outside the chain of saves, so a scan's next save need not wait for it.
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

/** What a refused count says: the server's own sentence, else a generic one
 * that names the row — its product, then its shelf, batch and expiry, which
 * tell it from its siblings under one code — because the toast outlives the
 * card the reader is on. */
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

/** The distinct first segments of the rows' shelf codes, sorted — the
 * choices of the location-level filter. */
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

  // What the reader has typed but not yet saved lives here; everything that
  // counts or summarises reads the stock take's own rows instead.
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
  const inFlightSavesRef = useRef<
    Map<string, { key: string; promise: Promise<boolean> }>
  >(new Map());
  // Values this screen has just written, kept until the next server snapshot
  // carries them, so finishing right after a save sees the number it sent.
  const localSavedRef = useRef<Map<string, SavedDraftFields>>(new Map());
  const recordLocalSaved = (itemId: string, saved: SavedDraftFields) => {
    const previous = localSavedRef.current.get(itemId);
    localSavedRef.current.set(itemId, { ...previous, ...saved });
  };
  // A fresh server snapshot (a refetch after another counter's change) is
  // the truth and replaces any local write kept until it arrived.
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
  // Stable refs for useCallback deps — the mutation result objects are
  // recreated every render.
  const cancelMutate = cancelMutation.mutate;
  // Saves leave one after another. A count is an absolute number and the
  // server keeps whichever arrives last, so two scans of one shelf sent side
  // by side stored 3 after 4 whenever the first request was the slow one —
  // the screen said 4, the stock take said 3, and nothing said a scan was lost.
  const savesRef = useRef<Promise<void>>(Promise.resolve());
  // Rows the surplus endpoint created that the stock take on screen may not
  // carry yet: the next scan of the same record counts onto that row rather
  // than asking to create it a second time.
  const createdLinesRef = useRef<Record<string, string>>({});

  const getItemById = (itemId: string): Item | undefined =>
    itemList(itemsInside).find((item) => item.id === itemId);

  const getStockTakeItem = (itemId: string): StockTakeItem | undefined =>
    (latestLinesRef.current ?? []).find((item) => item.item_id === itemId);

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
    lines: StockTakeItem[],
  ): boolean => {
    const dirty = dirtyRef.current[itemId];
    if (!dirty) return false;
    const line = lines.find((item) => item.item_id === itemId);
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
    isUnsavedAgainst(itemId, latestLinesRef.current ?? []);

  const handleAddItem = (item: Item) => {
    if (!item.id) return;
    const existingItem = stockTake?.items?.find((i) => i.item_id === item.id);
    if (existingItem) {
      handleQuantityStep(item.id, 1);
    } else {
      // A find joins the list before it is counted: the row carries the
      // record's unit, batch and expected quantity, and its box stays empty
      // until the counter says what is on the shelf. A prefilled 1 was a
      // count nobody made, and it left the bar still saying the record was
      // outside the list.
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
    // Create the product in the counted location, then
    // register it as a surplus on the stock take.
    if (!payload.name.trim() || !stockTake?.location_id) return;
    createItemMutation.mutate(
      {
        name: payload.name.trim(),
        barcode: payload.barcode.trim() || undefined,
        // Opened holding nothing: the counted quantity is the surplus row's,
        // and the count posts it when it closes. Created with it, the goods
        // were on the shelf before the count was closed — a cancelled count
        // left them there — and the row's baseline read the same number as
        // its count, so the correction document had no line for them.
        quantity: 0,
        category_id: payload.categoryId || undefined,
        uom_id: payload.uomId || undefined,
        // Created beside the counted stock; no template match to contradict —
        // the flag is sent as an explicit "no".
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

  /**
   * What this screen can refuse without asking the server: a number finer
   * than the row's unit, and "other" with nothing said. The row then says so.
   */
  const isRefusedHere = (
    itemId: string,
    quantity: number,
    reason: DraftReason,
  ): boolean => {
    const line = getStockTakeItem(itemId);
    // The unit says how finely its quantity may be stated, and the server
    // checks it on the way in. Asked here first, the answer arrives while the
    // person is still standing at the shelf and the number is still in the
    // box, with the row marked by the refusal.
    // A row whose record holds a fraction below one is an opened package:
    // its remainder is what the counter sees, and it may be typed as it
    // stands. A sealed row keeps the step.
    const allowOpenRemainder =
      line?.system_quantity != null &&
      Number(line.system_quantity) > 0 &&
      Number(line.system_quantity) < 1;
    if (!fitsUnitStep(quantity, line?.uom_rounding, allowOpenRemainder)) {
      // The refusal names the unit; the name is the reader's word for it, not
      // the record's symbol ("pcs" inside an English sentence is readable,
      // "pcs" inside a Polish one is not).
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

    // "Other" carries nothing on its own, so there the note is the reason.
    // Refused here rather than by the server, so the number stays in its box
    // and the reason field says what is missing.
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
    // items already on the stock take list are saved through
    // PATCH …/items/{StockTakeItem.id}/count; only items found outside
    // the list go through the surplus endpoint (POST …/items).
    const line = getStockTakeItem(itemId);
    // An empty or unreadable box is no count: saving it as 0 would turn
    // "not counted" into "counted none" and zero the stock on completion.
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

  /**
   * Start saving a row and say whether it left this screen: false for a box
   * without a number and for what is refused here. The server's answer comes
   * to the row on its own.
   */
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

  /** A row nobody has counted and somebody still can: no number saved, none
   * in its box, and not an asset that is out. */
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
   * Save any row edited here whose boxes hold a number the server does not
   * know yet. Returns the rows with those saves applied and how many edited
   * rows still hold no readable number (a note on an uncounted row, an
   * emptied or malformed box) — those cannot be sent and are left for the
   * caller to warn about or refuse over, never silently dropped.
   */
  const flushPending = async (
    itemIds?: string[],
  ): Promise<{ lines: StockTakeItem[]; pending: number } | null> => {
    const lines = latestLinesRef.current ?? [];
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
      if (!isUnsavedAgainst(itemId, lines)) continue;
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

  /**
   * Choosing a reason is an answer of its own: on a row whose number is
   * already saved it goes to the server at once. "Other" waits for its note,
   * and a number still being typed waits for its own save.
   */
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

  // Whether a row is a discrepancy is the server's answer, not this screen's
  // arithmetic. A stock take may carry a tolerance — a difference small
  // enough that nobody is expected to explain it — and the rule lives in one
  // place, next to the write. Recomputed here as "counted != system", the
  // screen flagged rows the report did not, so the same count read two ways
  // gave two numbers and the wrong one was the one under the counter's nose.
  const hasDiscrepancy = (itemId: string): boolean =>
    getStockTakeItem(itemId)?.is_discrepancy === 1;

  // Which way it went is arithmetic, and stays here: the flag says whether
  // the difference counts, the numbers say which direction it goes.
  const getDiscrepancyType = (itemId: string): "missing" | "surplus" | null => {
    const stockTakeItem = getStockTakeItem(itemId);
    if (!hasDiscrepancy(itemId)) return null;
    if (!stockTakeItem || stockTakeItem.system_quantity === null) return null;
    const counted = savedQuantityOf(itemId);
    if (counted == null) return null;
    // A unit found away from the location it is recorded on keeps its one
    // row, moved to where it was found, and is flagged even when the number
    // agrees. On this location nothing of it was expected — the report says
    // the same — and read from the numbers alone it was no difference at
    // all, which hid the reason a tolerance then refused to close without.
    if (stockTakeItem.expected_location_id) return "surplus";
    const system = Number(stockTakeItem.system_quantity);
    const accounted = accountedCount(counted, stockTakeItem);
    if (accounted < system) return "missing";
    if (accounted > system) return "surplus";
    return null;
  };

  const allItemIds = Object.keys(countedQuantities);
  // progress is driven only by items that belong to the stock
  // take; products found outside the list (surpluses) get their own
  // counter and must not inflate "3 / 3 counted" or "1 / 0 items".
  const listedItemIds = new Set(
    (stockTake?.items ?? [])
      .map((item) => item.item_id)
      .filter((itemId): itemId is string => Boolean(itemId)),
  );
  // products present in the location or below it but not in the stock take
  // snapshot — the snapshot is silently silent about them otherwise.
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
  // Progress counts rows the stock take holds, not rows somebody typed into.
  // A number in the box is one button press away from being a count and is
  // gone the moment the screen is left; counted here, the bar read "2 / 6"
  // over a stock take the server knew as "1 / 6" and said so for the whole
  // hour of counting. This is the same number the server publishes as
  // `counted_items_count`, derived from the rows so that the bar and the
  // cards can never disagree.
  const countedCount = (stockTake?.items ?? []).filter(
    (item) => item.counted_quantity != null,
  ).length;
  // Surpluses stay a count of what is on screen: a saved one joins the stock
  // take's own rows and is counted above, so a saved-only reading would
  // always be zero.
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

  // The shared gate the module tabs, the mobile bar and the header's back
  // arrow all route through. Counting is a form like any other here: what is
  // in the boxes is unsaved work, and walking off the screen threw it away
  // without a word — an hour of shelf counting for one tap on the wrong tab.
  // A count box saves as it loses focus, which is what a press on an exit does
  // to it: the question waits for that save. Offline the save is parked until
  // the network returns, so the number is unsaved now.
  useFormGuard(unsavedCount > 0, t("stock_takes:form.guardName"), async () => {
    if (onlineManager.isOnline()) await savesRef.current;
    return Object.keys(countedRef.current).some(isUnsaved);
  });

  // Declared here rather than beside the other mutations because finishing
  // saves pending rows before the confirmation and the completion.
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
    // A count that "does not exist" reads to the person walking the shelf as
    // work lost. Only a 404 says that; a 500 says the question went unanswered.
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
