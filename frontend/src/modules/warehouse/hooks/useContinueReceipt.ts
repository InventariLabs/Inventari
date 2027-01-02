import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useOrderOpenReceipts } from "@/hooks/useOpenPurchaseOrders";
import { isTemporaryNumber } from "@/modules/warehouse/lib/documentTitle";
import { receiptPath } from "@/modules/warehouse/lib/receiptPath";

/**
 * The order's open receipt to carry on with instead of starting another: a
 * confirmed one before a draft, the oldest of them. One waiting for approval
 * takes no goods yet. `loading` until the order's receipts are known.
 */
export function useContinueReceipt(orderId: string | null) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const { receipts, isLoading } = useOrderOpenReceipts(orderId);
  // The server lists the newest first.
  const oldest = [...receipts].reverse();
  const receipt =
    oldest.find((one) => one.status === "CONFIRMED") ??
    oldest.find((one) => one.status === "DRAFT");

  return {
    loading: isLoading,
    action: receipt
      ? {
          // A draft's full title does not fit a phone's button.
          label: isTemporaryNumber(receipt.number)
            ? t("receive.openReceipts.finishDraft", {
                suffix: receipt.number.slice(-4),
              })
            : t("receive.openReceipts.receiveThrough", {
                number: receipt.number,
              }),
          onClick: () => navigate(receiptPath(receipt)),
        }
      : null,
  };
}
