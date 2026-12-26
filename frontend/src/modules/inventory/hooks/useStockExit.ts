import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import {
  useAddItemQuantity,
  useConsumeItem,
  useDiscardItem,
} from "@/modules/inventory/hooks/useItemMutations";
import { toAmount } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  isDisposalReason,
  reasonLabelKey,
  type StockReason,
} from "@/modules/inventory/constants/stockReasons";
import type { Item } from "@/types";
import type { SaidAmount } from "../lib/removeAmount";

/**
 * Taking stock off a record, with the reason the reader picked.
 *
 * Every host of the amount dialog (the product list, the product page, the
 * scan sheet) sends its answer through this one hook, so a disposal reason
 * reaches the discard endpoint and a use reaches consume, and the toast that
 * follows says back what the reader chose and offers to undo the removal.
 */
export function useStockExit() {
  const { t } = useTranslation(["items", "labels", "common"]);
  const navigate = useNavigate();
  const consumeItemMutation = useConsumeItem();
  const discardItemMutation = useDiscardItem();
  const addQuantityMutation = useAddItemQuantity();
  return useMemo(() => {
    // The reader picked a reason; the confirmation has to say it back —
    // "used up" after picking "Expired" reports a different event than the
    // one that just happened.
    const finishedMessage = (reason: string) =>
      reason === "USED"
        ? t("labels:quickAdd.finished")
        : t("items:quickActions.finishedWithReason", {
            reason: t(reasonLabelKey(reason as StockReason)),
          });
    // The dialog lets the reader remove any amount, so the confirmation names
    // the amount that was asked for, not a fixed single unit.
    const consumedMessage = (
      reason: string,
      updatedItem: Item,
      quantity: number,
      said?: SaidAmount,
    ) => {
      const removed = formatQuantityLocalized(
        t,
        said?.quantity ?? quantity,
        said?.symbol ?? updatedItem.uom?.symbol,
        said ? said.rounding : updatedItem.uom?.rounding,
      );
      const remaining = formatQuantityLocalized(
        t,
        updatedItem.quantity,
        updatedItem.uom?.symbol,
        updatedItem.uom?.rounding,
      );
      // The key scan reads placeholders only from options written inline.
      return reason === "USED"
        ? t("items:quickActions.consumedSuccessRemaining", {
            removed,
            remaining,
          })
        : t("items:quickActions.consumedSuccessWithReason", {
            reason: t(reasonLabelKey(reason as StockReason)),
            removed,
            remaining,
          });
    };
    // Undoing the removal adds the amount back as a correction of the record
    // read under the lock. A used-up record is brought back to the shelf it
    // left by the same step, so the undo lands where the goods stood.
    const undo = async (itemId: string, quantity: number) => {
      try {
        const restored = await addQuantityMutation.mutateAsync({
          itemId,
          quantity,
        });
        toast.success(
          t("items:quickActions.consumeUndone", {
            remaining: formatQuantityLocalized(
              t,
              restored.quantity,
              restored.uom?.symbol,
              restored.uom?.rounding,
            ),
          }),
        );
      } catch (error) {
        toast.error(
          extractApiError(error, t("items:quickActions.undoConsumeFailed")),
        );
      }
    };
    const undoAction = (itemId: string, quantity: number) => ({
      label: t("common:actions.undo"),
      onClick: () => void undo(itemId, quantity),
    });
    // Consuming the last unit files the record under the virtual Consumed
    // location, so it vanishes from this list — say so, hand the way back to
    // the record, and keep the undo beside it.
    const usedUpToastOptions = (itemId: string, quantity: number) => ({
      description: t("items:quickActions.recordLeftList"),
      action: undoAction(itemId, quantity),
      cancel: {
        label: t("items:quickActions.openRecord"),
        onClick: () => navigate(`/inventory/items/${itemId}`),
      },
    });
    const announce = (
      updatedItem: Item,
      itemId: string,
      quantity: number,
      reason: string,
      said?: SaidAmount,
    ) => {
      if (updatedItem.is_deleted) {
        toast.success(finishedMessage(reason));
      } else if ((toAmount(updatedItem.quantity) ?? 0) <= 0) {
        toast.success(
          finishedMessage(reason),
          usedUpToastOptions(itemId, quantity),
        );
      } else {
        toast.success(consumedMessage(reason, updatedItem, quantity, said), {
          action: undoAction(itemId, quantity),
        });
      }
    };
    // Thrown out is not used up: a disposal reason goes to the discard
    // endpoint, whose action the ledger, the journal and the waste report
    // can tell apart from a use. Routed through consume, every bin read as
    // 0.00 wasted and the journal said "Use" beside the word "DISPOSED".
    const stockExitMutation = (reason: string) =>
      isDisposalReason(reason) ? discardItemMutation : consumeItemMutation;
    const request = (
      itemId: string,
      quantity: number,
      reason: string,
      notes?: string,
      said?: SaidAmount,
    ) => ({
      itemId,
      quantity: said?.quantity ?? quantity,
      reason,
      notes,
      uomId: said?.uomId,
    });
    return {
      // `quantity` is in the record's unit, which is what an undo adds back;
      // `said` is what the request and the confirmation speak in.
      mutate: (
        itemId: string,
        quantity = 1,
        reason = "USED",
        notes?: string,
        said?: SaidAmount,
      ) =>
        stockExitMutation(reason).mutate(
          request(itemId, quantity, reason, notes, said),
          {
            onSuccess: (updatedItem) =>
              announce(updatedItem, itemId, quantity, reason, said),
            onError: (error: unknown) => {
              toast.error(
                extractApiError(
                  error,
                  isDisposalReason(reason)
                    ? t("items:quickActions.discardFailed")
                    : t("items:quickActions.consumeFailed"),
                ),
              );
            },
          },
        ),
      mutateAsync: async (
        itemId: string,
        quantity = 1,
        reason = "USED",
        notes?: string,
        said?: SaidAmount,
      ) => {
        const updatedItem = await stockExitMutation(reason).mutateAsync(
          request(itemId, quantity, reason, notes, said),
        );
        announce(updatedItem, itemId, quantity, reason, said);
      },
      isPending: consumeItemMutation.isPending || discardItemMutation.isPending,
      variables: consumeItemMutation.variables ?? discardItemMutation.variables,
    };
  }, [
    consumeItemMutation,
    discardItemMutation,
    addQuantityMutation,
    t,
    navigate,
  ]);
}
