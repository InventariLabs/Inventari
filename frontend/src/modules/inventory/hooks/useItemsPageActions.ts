import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import {
  onePreparedAtATime,
  showExportProgress,
} from "@/modules/shared/lib/exportProgress";
import { ReadableError, extractApiError } from "@/lib/errors";
import {
  useDeleteItems,
  type ItemDeleteFailure,
} from "@/modules/inventory/hooks/useItemMutations";
import type { TranslateFn } from "@/types/i18n";
import { downloadBlob } from "@/utils/helpers";
import { getTodayFilename } from "@/utils/formatters";
import type { Item, StorageLocationSummary } from "@/types";
import type { ItemAggregatesParams } from "./useItems";
import { useStockExit } from "./useStockExit";
import type { SwipeExit } from "../components/items/useSwipeExit";

/** How many refused rows a result names before counting the rest. */
const MAX_NAMED_REFUSALS = 3;

/**
 * The refused rows by product name; a long batch names the first few and counts the
 * rest, while the selection keeps them all.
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
}

/** The Items page's actions and mutations (bulk delete, swipes, export). */
export function useItemsPageActions({
  items,
  storageFilter,
  exportParams,
  storages,
  setConsumeDialogItem,
}: UseItemsPageActionsParams) {
  const { t } = useTranslation(["items", "labels", "common"]);

  const consumeMutation = useStockExit();

  const handleConsume = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item) setConsumeDialogItem(item);
    },
    [items, setConsumeDialogItem],
  );

  /**
   * A card's left swipe after its Undo window: the whole quantity booked as used up or
   * thrown away, through the same exit as every other.
   */
  const handleSwipeExit = useCallback<SwipeExit>(
    (id, quantity, reason) => {
      consumeMutation.mutate(id, quantity, reason);
    },
    [consumeMutation],
  );

  /**
   * Names seen on the list, kept after a row leaves (a selected row can go before the
   * batch answers), as results name products, not ids.
   */
  const knownNames = useRef(new Map<string, string>());
  useEffect(() => {
    for (const item of items) knownNames.current.set(item.id, item.name);
  }, [items]);

  /**
   * A bulk delete asks one reason for the batch, in the single delete's dialog, so
   * every archived row carries it.
   */
  const [bulk, setBulk] = useState<{
    ids: string[];
    /** Names as selected, in case the page changes before the answer. */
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
  /**
   * If every row is refused the error propagates, so the dialog keeps reason and note
   * and names each refusal; a partial refusal closes with the result, leaving only
   * refused rows selected.
   */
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

  // The params object is new each render and the header is set in an effect, so read
  // them from a ref or the header would be re-set forever.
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
    consumeMutation,
    handleConsume,
    handleSwipeExit,
    handleBulkDelete,
    bulkDelete,
    handleExport,
  };
}
