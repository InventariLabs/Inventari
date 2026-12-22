import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import {
  onePreparedAtATime,
  showExportProgress,
} from "@/modules/shared/lib/exportProgress";
import { ReadableError, extractApiError } from "@/lib/errors";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import {
  useDeleteItem,
  useDeleteItems,
  type ItemDeleteFailure,
} from "@/modules/inventory/hooks/useItemMutations";
import type { TranslateFn } from "@/types/i18n";
import { downloadBlob } from "@/utils/helpers";
import { getTodayFilename } from "@/utils/formatters";
import type { Item, StorageLocationSummary } from "@/types";
import type { ItemAggregatesParams } from "./useItems";
import { useStockExit } from "./useStockExit";
import { useAddOneUnit } from "./useAddOneUnit";
import { useBringBackItem } from "./useBringBackItem";
import type { SwipeExit } from "../components/items/useSwipeExit";

/** How many refused rows a result names before counting the rest. */
const MAX_NAMED_REFUSALS = 3;

/**
 * Which rows a batch refused and why, in the reader's terms: products by
 * name, not by id. A long batch names the first few and counts the rest; the
 * selection still holds every one of them.
 */
function refusedDetail(
  failures: ItemDeleteFailure[],
  nameById: Map<string, string>,
  t: TranslateFn,
): string {
  const named = failures
    .slice(0, MAX_NAMED_REFUSALS)
    .map(({ itemId, error }) => {
      const label = nameById.get(itemId) ?? itemId;
      return `${label} — ${extractApiError(
        error,
        t("items:messages.deleteFailed"),
      )}`;
    });
  const rest = failures.length - named.length;
  if (rest > 0) {
    named.push(t("items:messages.bulkDeleteMore", { count: rest }));
  }
  return named.join("; ");
}

interface UseItemsPageActionsParams {
  items: Item[];
  storageFilter: string;
  /** The list's own query params, so the sheet holds the rows on screen. */
  exportParams: ItemAggregatesParams;
  storages?: StorageLocationSummary[];
  setConsumeDialogItem: (item: Item | null) => void;
  setDeleteReasonItem: (item: Item | null) => void;
}

/**
 * Action handlers + mutations for the Items page (delete, consume, stock
 * quick-actions, export). Extracted from ItemsPage.tsx to keep the page
 * component focused on rendering.
 */
export function useItemsPageActions({
  items,
  storageFilter,
  exportParams,
  storages,
  setConsumeDialogItem,
  setDeleteReasonItem,
}: UseItemsPageActionsParams) {
  const { t } = useTranslation(["items", "labels", "common"]);

  const deleteItemMutation = useDeleteItem();
  const deleteMutation = useMemo(
    () => ({
      // For the reason dialog, which has to know whether the delete happened:
      // the rejection keeps it open with the reason and note still typed in,
      // instead of closing over a delete that never took place.
      mutateAsync: async (itemId: string, reason?: string, notes?: string) => {
        await deleteItemMutation.mutateAsync({ itemId, reason, notes });
        const record = items.find((entry) => entry.id === itemId);
        toast.success(
          t(
            record && isEquipmentRecord(record)
              ? "items:messages.assetDisposed"
              : "messages.itemDeleted",
          ),
        );
      },
      isPending: deleteItemMutation.isPending,
      variables: deleteItemMutation.variables,
    }),
    [deleteItemMutation, items, t],
  );

  const consumeMutation = useStockExit();

  const handleConsume = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item) setConsumeDialogItem(item);
    },
    [items, setConsumeDialogItem],
  );

  /** One way to delete a record, and it asks why. Every delete path asks, so
   * the reasons on file say what happened to the things, not which button was
   * pressed. */
  const handleDelete = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item) setDeleteReasonItem(item);
    },
    [items, setDeleteReasonItem],
  );

  /** A card's left swipe, once its question is answered and the Undo window
   * has closed: the record's whole quantity is booked as used up or thrown
   * away, through the door every other stock exit uses. */
  const handleSwipeExit = useCallback<SwipeExit>(
    (id, quantity, reason) => {
      consumeMutation.mutate(id, quantity, reason);
    },
    [consumeMutation],
  );

  /** Names the list has shown, kept after their row leaves the page: a
   *  selected row can go (deleted elsewhere, or by its own action) before the
   *  batch answers, and a result names products, never their ids. */
  const knownNames = useRef(new Map<string, string>());
  useEffect(() => {
    for (const item of items) knownNames.current.set(item.id, item.name);
  }, [items]);

  /** Deleting a whole selection asks why once, for the batch, in the dialog
   * the single delete uses: every archived row then carries the reason it was
   * given instead of none. */
  const [bulk, setBulk] = useState<{
    ids: string[];
    /** The rows' names as the selection was made, so the result can name a
     *  row even if a refresh changes the page before the answer arrives. */
    nameById: Map<string, string>;
    onDeleted?: (deletedIds: string[]) => void;
  } | null>(null);
  const handleBulkDelete = useCallback(
    (ids: string[], onDeleted?: (deletedIds: string[]) => void) => {
      if (ids.length === 0) return;
      setBulk({
        ids,
        nameById: new Map(knownNames.current),
        onDeleted,
      });
    },
    [],
  );
  const { mutateAsync: deleteItems, isPending: deleteItemsPending } =
    useDeleteItems();
  /** The batch's delete, run once the reason is chosen. A batch where every
   * row was refused propagates, so the dialog stays up with the reason and
   * note as typed and names each refusal; a partly refused batch closes with
   * the result and leaves only the refused rows selected for a retry. */
  const bulkDelete = useMemo(
    () => ({
      ids: bulk?.ids ?? null,
      isPending: deleteItemsPending,
      cancel: () => setBulk(null),
      mutateAsync: async (reason: string, notes: string) => {
        if (!bulk) return;
        const { deletedIds, failures } = await deleteItems({
          itemIds: bulk.ids,
          reason,
          notes: notes || undefined,
        });
        if (deletedIds.length === 0 && failures.length > 0) {
          throw new ReadableError(refusedDetail(failures, bulk.nameById, t));
        }
        if (failures.length > 0) {
          toast.warning(
            `${t("items:messages.bulkDeleteDone", {
              count: deletedIds.length,
            })}, ${t("items:messages.bulkDeleteRefused", {
              count: failures.length,
            })}`,
            { description: refusedDetail(failures, bulk.nameById, t) },
          );
        } else {
          toast.success(
            t("items:messages.itemDeleted", { count: deletedIds.length }),
          );
        }
        bulk.onDeleted?.(deletedIds);
        setBulk(null);
      },
    }),
    [bulk, t, deleteItems, deleteItemsPending],
  );

  const { addOne } = useAddOneUnit();
  /** The counterpart of "Remove 1 unit", offered beside it rather than one
   *  click deeper in the actions sheet. */
  const handleAddOne = useCallback(
    (id: string) => {
      if (!items.some((i) => i.id === id)) return;
      addOne(id);
    },
    [items, addOne],
  );

  const { bringBack } = useBringBackItem();
  /** The way back from "used up": the record returns to the shelf it left,
   *  using the shelf the server kept instead of asking the reader for it. */
  const handleBringBack = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item) bringBack(item);
    },
    [items, bringBack],
  );

  // The params object is rebuilt every render; the page mounts this handler
  // in the header inside an effect, so a handler that changed with the
  // params would re-set the header on every render, without end.
  const exportParamsRef = useRef(exportParams);
  exportParamsRef.current = exportParams;

  const handleExport = useCallback(
    () =>
      onePreparedAtATime("items-export", async () => {
        try {
          toast.loading(t("common:actions.exporting"), { id: "items-export" });
          const blob = await itemsApi.exportXlsx(
            exportParamsRef.current,
            showExportProgress(t, "items-export"),
          );
          const storageName = storages?.find(
            (s) => s.id === storageFilter,
          )?.name;
          downloadBlob(
            blob,
            `inventory${storageName ? `_${storageName.toLowerCase().replace(/\s+/g, "_")}` : ""}_${getTodayFilename()}.xlsx`,
          );
          toast.success(t("common:actions.exportSuccess"), {
            id: "items-export",
          });
        } catch (error) {
          toast.error(extractApiError(error, t("common:actions.exportError")), {
            id: "items-export",
          });
        }
      }),
    [storageFilter, storages, t],
  );

  return {
    deleteMutation,
    consumeMutation,
    handleConsume,
    handleAddOne,
    handleBringBack,
    handleDelete,
    handleSwipeExit,
    handleBulkDelete,
    bulkDelete,
    handleExport,
  };
}
