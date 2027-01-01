import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { extractApiError } from "@/lib/errors";
import type { Item, LabelScanView } from "@/types";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { firstToUse, withScannedFree } from "../lib/scannedStock";
import { formatDate, formatDateTime } from "@/utils/helpers";
import { useStockExit } from "./useStockExit";

/**
 * Taking stock off a scanned label, with the amount-and-reason dialog of the list and
 * product page. The per-location "−" names its record; the button under the list names
 * none and takes from the first record of the sheet with something free.
 */
export function useScanStockConsume(
  scanned: LabelScanView | null,
  refreshStockSheet: () => Promise<void>,
): {
  consumeFrom: (itemId?: string) => Promise<void>;
  consumeDialog: ReactNode;
} {
  const { t } = useTranslation(["scan", "labels", "items"]);
  const stockExit = useStockExit();
  const [askingItem, setAskingItem] = useState<Item | null>(null);

  const consumeFrom = useCallback(
    async (itemId?: string) => {
      const items = scanned?.stock_summary?.items ?? [];
      const chosenId = itemId ?? firstToUse(items)?.id;
      if (!chosenId) return;

      try {
        setAskingItem(
          withScannedFree(await itemsApi.getById(chosenId), scanned),
        );
      } catch (error: unknown) {
        // Let the server's own refusal through; the generic sentence reads as a
        // breakage.
        toast.error(extractApiError(error, t("errorConsuming")));
      }
    },
    [scanned, t],
  );

  const record = scanned?.stock_summary?.items.find(
    (it) => it.id === askingItem?.id,
  );
  const consumeDialog = askingItem ? (
    <ConsumeDialog
      open
      takenFrom={
        record && {
          place: record.location_path || record.location,
          details: [
            record.lot &&
              t("labels:stockActions.lotLabel", { lot: record.lot }),
            record.expiry_date &&
              t("labels:stockActions.scannedExpiry", {
                date: formatDate(record.expiry_date),
              }),
            record.opened_at &&
              `${t("items:history.actions.OPENED")} ${formatDateTime(record.opened_at)}`,
          ]
            .filter(Boolean)
            .join(" · "),
        }
      }
      item={askingItem}
      onConfirm={async (...answer) => {
        // The dialog's reason picks the endpoint, as on the product list.
        await stockExit.mutateAsync(askingItem.id, ...answer);
        setAskingItem(null);
        await refreshStockSheet();
      }}
      onCancel={() => setAskingItem(null)}
    />
  ) : null;

  return { consumeFrom, consumeDialog };
}
