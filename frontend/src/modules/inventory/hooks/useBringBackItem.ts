import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import type { Item } from "@/types";
import { emptiedFromId } from "../lib/emptiedFrom";
import { useMoveItem } from "./useItemMutations";

/**
 * Returns a used-up record from its virtual place to the shelf it was emptied from,
 * which the record keeps.
 */
export function useBringBackItem() {
  const { t } = useTranslation(["items"]);
  const { mutate: moveItem, isPending } = useMoveItem();

  const bringBack = useCallback(
    (item: Item, onDone?: () => void) => {
      const shelfId = emptiedFromId(item);
      if (!shelfId) return;
      moveItem(
        { itemId: item.id, storageLocationId: shelfId },
        {
          onSuccess: () => {
            toast.success(
              t("items:quickActions.broughtBack", { name: item.name }),
            );
            onDone?.();
          },
          onError: (error: unknown) => {
            toast.error(
              extractApiError(error, t("items:quickActions.bringBackFailed")),
            );
          },
        },
      );
    },
    [moveItem, t],
  );

  return { bringBack, isPending };
}
