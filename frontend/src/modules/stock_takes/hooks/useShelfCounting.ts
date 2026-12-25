import { useState, type MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  extractApiError,
  extractApiErrorField,
  extractApiErrorRows,
} from "@/lib/errors";
import { toAmount } from "@/utils/formatters";
import {
  countedAmount,
  countedText,
} from "@/modules/stock_takes/countingQuantity";
import { isOut } from "@/modules/stock_takes/countField";
import type {
  CountedLocation,
  ShelfClosed,
  StockTake,
  StockTakeItem,
} from "@/modules/stock_takes/types/stock-takes";
import {
  useCloseStockTakeLocation,
  type useAddStockTakeItem,
  type useCountStockTakeItem,
} from "@/modules/stock_takes/hooks/useStockTakes";
import type { useConfirm } from "@/hooks/useConfirm";

/** A close the server refused until somebody says where reserved goods are. */
interface HeldAtClose {
  location: string;
  /** The rows the refusal names. */
  rows: Record<string, unknown>[];
  shelfId: string;
  onClosed: (closed: ShelfClosed) => void;
}

interface Options {
  /** The count as the server holds it: its rows and its place. */
  stockTake: StockTake | undefined;
  confirm: ReturnType<typeof useConfirm>["confirm"];
  /** Saves the rows whose boxes still hold a count, or returns null on refusal. */
  flushPending: (
    itemIds?: string[],
  ) => Promise<{ lines: StockTakeItem[]; pending: number } | null>;
  onSaveError: (itemId: string, message: string) => void;
  onSaveSuccess: (itemId: string, savedQuantity?: number) => void;
  surplusMutation: ReturnType<typeof useAddStockTakeItem>;
  countMutation: ReturnType<typeof useCountStockTakeItem>;
  /** The counting screen's save queue: a find waits for the saves before it. */
  savesRef: MutableRefObject<Promise<void>>;
  /** Marks a save as in flight, so finishing waits for it like for any save. */
  trackSave: (saved: Promise<void>) => Promise<void>;
  /** Rows the surplus endpoint created, by record, before the list shows them. */
  createdLinesRef: MutableRefObject<Record<string, string>>;
  handleQuantityChange: (itemId: string, text: string) => void;
  oneMoreThan: (itemId: string) => string;
  /** A shelf scan or a find was taken: the code leaves the search box. */
  onDone: () => void;
}

/**
 * Counting by location: which shelf the count stands at, and what is found
 * on it.
 *
 * A scanned label of a location the count covers sets the shelf; the list
 * narrows to its rows and a product scanned next is counted there. Goods
 * with no row on that shelf are recorded as found on it — the first find
 * opens the row (and, where the goods were expected on another shelf, a
 * record of them on this one — or, for a unit with a serial number, moves its
 * own row here); the server answers a second find with the row it already
 * has, which then gets one more like any scanned row.
 */
export function useShelfCounting({
  stockTake,
  confirm,
  flushPending,
  onSaveError,
  onSaveSuccess,
  surplusMutation,
  countMutation,
  savesRef,
  trackSave,
  createdLinesRef,
  handleQuantityChange,
  oneMoreThan,
  onDone,
}: Options) {
  const { t } = useTranslation(["stock_takes"]);
  const [shelf, setShelf] = useState<CountedLocation | null>(null);
  const closeMutation = useCloseStockTakeLocation(stockTake?.id);
  const [heldAtClose, setHeldAtClose] = useState<HeldAtClose | null>(null);

  /**
   * Done with the shelf: what nobody counted on it is counted as 0, and a
   * shelf with nothing on it is confirmed as empty. The confirmation names
   * how many rows that is and never what they held — a blind count stays
   * blind. A number still in its box is saved first; a save that fails stops
   * the close and leaves its row marked.
   */
  const closeShelf = async () => {
    if (!shelf) return;
    const onShelfIds = (stockTake?.items ?? [])
      .filter((line) => line.location_id === shelf.id && line.item_id)
      .map((line) => line.item_id as string);
    const flushed = await flushPending(onShelfIds);
    if (!flushed) return;
    if (flushed.pending > 0) {
      toast.error(t("shelf.closeUnsaved", { count: flushed.pending }));
      return;
    }
    // An asset that is out stays uncounted: closing leaves it alone.
    const onShelf = flushed.lines.filter(
      (line) =>
        line.location_id === shelf.id &&
        !(isOut(line) && line.counted_quantity == null),
    );
    const uncounted = onShelf.filter((line) => line.counted_quantity == null);
    const empty = onShelf.every(
      (line) => toAmount(line.counted_quantity) === 0,
    );
    const location = shelf.path;
    const message =
      uncounted.length > 0
        ? t("shelf.closeUncounted", { count: uncounted.length, location })
        : empty
          ? t("shelf.closeEmpty", { location })
          : t("shelf.closeCounted", { location });
    const proceed = await confirm({
      title: t("shelf.closeTitle"),
      message,
      confirmLabel: t("shelf.closeConfirm"),
    });
    if (!proceed) return;
    // A scan still on its way is part of the shelf's count, not a row to zero.
    await savesRef.current;
    const onClosed = (closed: ShelfClosed) => {
      for (const line of uncounted) {
        if (!line.item_id) continue;
        handleQuantityChange(line.item_id, "0");
        // The server wrote the zero, not this counter: acknowledge it so
        // the row is not kept pending and written back over a recount.
        onSaveSuccess(line.item_id, 0);
      }
      // What closing changed comes first: rows counted as 0 are the news.
      toast.success(
        closed.counted_as_zero > 0
          ? t("shelf.closedDone", { count: closed.counted_as_zero, location })
          : closed.empty
            ? t("shelf.closedEmptyDone", { location })
            : t("shelf.closedCountedDone", { location }),
      );
    };
    closeMutation.mutate(
      { locationId: shelf.id },
      {
        onSuccess: onClosed,
        onError: (error) => {
          const rows = extractApiErrorRows(error, "held_items");
          if (rows && rows.length > 0) {
            setHeldAtClose({ location, rows, shelfId: shelf.id, onClosed });
          } else {
            toast.error(extractApiError(error, t("errors.saveFailed")));
          }
        },
      },
    );
  };

  /** Close the refused location with the answer; a failure stays with the
   * question that is still open. */
  const answerHeldAtClose = async (heldCounted: boolean) => {
    if (!heldAtClose) return;
    const closed = await closeMutation.mutateAsync({
      locationId: heldAtClose.shelfId,
      heldCounted,
    });
    setHeldAtClose(null);
    heldAtClose.onClosed(closed);
  };

  const countFoundOnShelf = (itemId: string, onShelf: CountedLocation) => {
    onDone();
    let failedId = itemId;
    // A failed find has a row to mark only when that row is on the shelf
    // being counted. Goods with no row yet, or a row hidden by the shelf
    // filter, have no card to show the message or edit it away — their
    // failure is told by the toast, not left blocking every finish.
    const failFind = (id: string, message: string) => {
      const line = (stockTake?.items ?? []).find((item) => item.item_id === id);
      if (line && line.location_id === onShelf.id) {
        onSaveError(id, message);
      }
      toast.error(message);
    };
    const write = async () => {
      try {
        const created = await surplusMutation.mutateAsync({
          itemId,
          quantity: 1,
          shelfId: onShelf.id,
        });
        onSaveSuccess(itemId);
        if (!created.item_id) return;
        createdLinesRef.current[created.item_id] = created.id;
        handleQuantityChange(
          created.item_id,
          countedText(created.counted_quantity),
        );
        onSaveSuccess(
          created.item_id,
          toAmount(created.counted_quantity) ?? undefined,
        );
      } catch (error) {
        const lineId = extractApiErrorField(error, "stock_take_item_id");
        const recordId = extractApiErrorField(error, "item_id");
        if (!lineId || !recordId) throw error;
        failedId = recordId;
        createdLinesRef.current[recordId] = lineId;
        const next = oneMoreThan(recordId);
        handleQuantityChange(recordId, next);
        await countMutation.mutateAsync({
          stockTakeItemId: lineId,
          quantity: countedAmount(next) ?? 0,
        });
        onSaveSuccess(recordId, countedAmount(next) ?? 0);
      }
    };
    savesRef.current = trackSave(
      savesRef.current.then(write).catch((error: Error) => {
        const message = extractApiError(error, t("errors.saveFailed"));
        failFind(failedId, message);
      }),
    );
  };

  return {
    shelf,
    /** Stand at a shelf of this count, or at none (`null`: the whole location). */
    setShelf: (next: CountedLocation | null) => {
      setShelf(next);
      onDone();
    },
    countFoundOnShelf,
    closeShelf,
    isClosing: closeMutation.isPending,
    heldAtClose,
    answerHeldAtClose,
    dismissHeldAtClose: () => setHeldAtClose(null),
    /**
     * A location label from outside the count: refused, naming the count's
     * place. The counter now stands somewhere this count does not cover, so
     * the shelf set before it no longer says where they are.
     */
    refuseShelfOutside: () => {
      setShelf(null);
      onDone();
      toast.error(
        t("shelf.outside", {
          location: stockTake?.location_name ?? "",
        }),
      );
    },
  };
}
