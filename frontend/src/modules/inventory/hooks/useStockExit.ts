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
 * Takes stock off with the picked reason. Every host of the amount dialog uses it, so
 * disposal reasons reach discard and uses reach consume, and the toast names the reason
 * and offers undo.
 */
export function useStockExit() {
  const { t } = useTranslation(["items", "labels", "common"]);
  const navigate = useNavigate();
  const consumeItemMutation = useConsumeItem();
  const discardItemMutation = useDiscardItem();
  const addQuantityMutation = useAddItemQuantity();
  return useMemo(() => {
    // Say back the picked reason: "used up" after "Expired" reports another event.
    const finishedMessage = (reason: string) =>
      reason === "USED"
        ? t("labels:quickAdd.finished")
        : t("items:quickActions.finishedWithReason", {
            reason: t(reasonLabelKey(reason as StockReason)),
          });
    // Name the amount asked for, not one unit.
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
    // Undo adds the amount back as a correction, which also returns a used-up record to
    // the shelf it left.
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
    // The last unit files the record under virtual Consumed, so it leaves the list: say
    // so, link to it, keep undo.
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
    // Disposal reasons go to discard, so the ledger, journal and waste report tell them
    // from use.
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
