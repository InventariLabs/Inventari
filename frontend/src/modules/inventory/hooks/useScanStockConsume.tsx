import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { extractApiError } from "@/lib/errors";
import type { Item, LabelScanView } from "@/types";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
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
 * Taking stock off a scanned label: the same amount-and-reason dialog the
 * product list and the product page open.
 *
 * The per-location "−" names its record. The button under the list names none,
 * so the pick follows every stock draw: an opened pack before a sealed one,
 * then the earliest date, then the oldest record.
 */
export function useScanStockConsume(
  scanned: LabelScanView | null,
  refreshStockSheet: () => Promise<void>,
): {
  consumeFrom: (itemId?: string) => Promise<void>;
  consumeDialog: ReactNode;
} {
  const { t } = useTranslation("scan");
  const stockExit = useStockExit();
  const [askingItem, setAskingItem] = useState<Item | null>(null);

  const consumeFrom = useCallback(
    async (itemId?: string) => {
      const items = scanned?.stock_summary?.items ?? [];
      const chosenId = itemId ?? firstToLeave(items)?.id;
      if (!chosenId) return;

      try {
        setAskingItem(await itemsApi.getById(chosenId));
      } catch (error: unknown) {
        // "Error while removing from stock" reads as a breakage; a refusal
        // reads as one too unless the server's own sentence is allowed through.
        toast.error(extractApiError(error, t("errorConsuming")));
      }
    },
    [scanned, t],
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
