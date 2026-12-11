import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { extractApiError } from "@/lib/errors";
import type { Item, LabelScanView } from "@/types";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { useScanConsume } from "./useScanActions";
import { useStockExit } from "./useStockExit";

type StockRecord = NonNullable<LabelScanView["stock_summary"]>["items"][number];

/** The earlier moment, with an empty one after every moment that exists. */
function byTimeThenEmpty(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return new Date(a).getTime() - new Date(b).getTime();
}

/**
 * The record a draw takes stock from first: an opened pack, then the earliest
 * date, then the oldest record. Only a record that still holds stock takes
 * part, as in the core draw: an emptied pack stays on the shelf at quantity 0
 * and the sheet hides it. The id settles what is still tied, as it does in the
 * core draw, so the pick never depends on the order the server listed the
 * records in.
 */
function firstToLeave(items: StockRecord[]): StockRecord | undefined {
  return items
    .filter((item) => item.quantity > 0)
    .sort(
      (a, b) =>
        Number(Boolean(b.opened_at)) - Number(Boolean(a.opened_at)) ||
        byTimeThenEmpty(a.expiry_date, b.expiry_date) ||
        byTimeThenEmpty(a.created_at, b.created_at) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )[0];
}

/**
 * Taking stock off a scanned label: one unit of the record the draw would
 * give first.
 *
 * The button under the list names one unit, its own unit and the pack that
 * leaves first ("Remove 1 kg (opened pack first)"), and this is the only entry
 * to that rule; it takes one unit, not the whole record, so a reader asking
 * for one kilogram keeps the other. The per-location "−" asks the same
 * question and answers it the same way. The pick follows every stock draw: an
 * opened pack before a sealed one, then the earliest date, then the oldest
 * record, so with no opened pack on the shelf the earliest date is the answer
 * the name gives. A record holding less than one unit cannot give "1": the
 * sheet asks how much instead, the way the product list does.
 */
export function useScanStockConsume(
  scanned: LabelScanView | null,
  refreshStockSheet: () => Promise<void>,
): {
  consumeFrom: (itemId?: string) => Promise<void>;
  consumeDialog: ReactNode;
} {
  const { t } = useTranslation("scan");
  const consumeMutation = useScanConsume();
  const stockExit = useStockExit();
  const [askingItem, setAskingItem] = useState<Item | null>(null);

  const consumeFrom = useCallback(
    async (itemId?: string) => {
      const items = scanned?.stock_summary?.items ?? [];
      let itemToConsumeId = itemId;
      if (!itemToConsumeId) {
        itemToConsumeId = firstToLeave(items)?.id;
      }
      if (!itemToConsumeId) return;

      try {
        const record = items.find((it) => it.id === itemToConsumeId);
        if (record && record.quantity < 1) {
          setAskingItem(await itemsApi.getById(itemToConsumeId));
          return;
        }
        await consumeMutation.mutateAsync({
          itemId: itemToConsumeId,
          quantity: 1,
        });
        await refreshStockSheet();
      } catch (error: unknown) {
        // "Error while removing from stock" reads as a breakage; a refusal
        // reads as one too unless the server's own sentence is allowed through.
        toast.error(extractApiError(error, t("errorConsuming")));
      }
    },
    [scanned, consumeMutation, refreshStockSheet, t],
  );

  const consumeDialog = askingItem ? (
    <ConsumeDialog
      open
      item={askingItem}
      onConfirm={async (quantity, reason, notes) => {
        // The dialog's reason picks the endpoint, as on the product list.
        await stockExit.mutateAsync(askingItem.id, quantity, reason, notes);
        setAskingItem(null);
        await refreshStockSheet();
      }}
      onCancel={() => setAskingItem(null)}
    />
  ) : null;

  return { consumeFrom, consumeDialog };
}
