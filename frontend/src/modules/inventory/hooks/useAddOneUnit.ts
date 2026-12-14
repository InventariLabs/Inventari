import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { toAmount } from "@/utils/formatters";
import type { TranslateFn } from "@/types/i18n";
import type { Item } from "@/types";
import { useAddItemQuantity, useUpdateItem } from "./useItemMutations";

/** The one unit a press adds or takes, as its button names it. */
export function oneUnitOf(t: TranslateFn, item: Item): string {
  return formatQuantityLocalized(t, 1, item.uom?.symbol, item.uom?.rounding);
}

/**
 * "Add one" from a row or a product page: one of the record's own unit, named
 * in the answer, with the way back beside it.
 *
 * Taking it back corrects the quantity rather than consuming, so a mistaken
 * press is not counted as something used up.
 */
export function useAddOneUnit() {
  const { t } = useTranslation(["items", "common"]);
  const { mutate, isPending } = useAddItemQuantity();
  const { mutateAsync: update } = useUpdateItem();

  const undo = useCallback(
    async (itemId: string) => {
      const failed = t("items:quickActions.undoAddFailed");
      try {
        // The record as it stands now: it may have been used since. Its
        // version makes a change landing in between refuse this one.
        const current = await itemsApi.getById(itemId);
        const left = (toAmount(current.quantity) ?? 0) - 1;
        if (left < 0) {
          toast.error(failed);
          return;
        }
        const saved = await update({
          id: itemId,
          data: { quantity: Number(left.toFixed(4)) },
          version: current.version,
        });
        toast.success(
          t("items:quickActions.addUndone", {
            remaining: formatQuantityLocalized(
              t,
              saved.quantity,
              saved.uom?.symbol,
              saved.uom?.rounding,
            ),
          }),
        );
      } catch (error) {
        toast.error(extractApiError(error, failed));
      }
    },
    [t, update],
  );

  const addOne = useCallback(
    (itemId: string, onAdded?: () => void) =>
      mutate(
        { itemId, quantity: 1 },
        {
          onSuccess: (updated: Item) => {
            const inUnit = (quantity: Item["quantity"] | number) =>
              formatQuantityLocalized(
                t,
                quantity,
                updated.uom?.symbol,
                updated.uom?.rounding,
              );
            toast.success(
              t("items:quickActions.addedOneSuccess", {
                added: inUnit(1),
                remaining: inUnit(updated.quantity),
              }),
              {
                action: {
                  label: t("common:actions.undo"),
                  onClick: () => void undo(itemId),
                },
              },
            );
            onAdded?.();
          },
          onError: (error: unknown) =>
            toast.error(
              extractApiError(error, t("items:quickActions.addOneFailed")),
            ),
        },
      ),
    [mutate, t, undo],
  );

  return { addOne, isPending };
}
