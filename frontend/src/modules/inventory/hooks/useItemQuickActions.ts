import React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Bell,
  Edit2,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useCanReadLocations, useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useStockExit } from "./useStockExit";
import { useBringBackItem } from "./useBringBackItem";
import { emptiedFromId } from "../lib/emptiedFrom";
import { toAmount } from "@/utils/formatters";
import { logger } from "@/utils/logger";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import type { Item } from "@/types";
import { useDeleteItem } from "@/modules/inventory/hooks/useItemMutations";
import {
  oneUnitOf,
  useAddOneUnit,
} from "@/modules/inventory/hooks/useAddOneUnit";
import {
  removeTriggerLabel,
  type SaidAmount,
} from "@/modules/inventory/lib/removeAmount";

export interface ItemQuickAction {
  id: string;
  label: string;
  icon: React.ElementType;
  onClick: () => void;
  isLoading?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** The step the card leads with. */
  primary?: boolean;
}

interface Options {
  /** Called after an action that finished with the record changed. */
  onDone: () => void;
  /** Opens the move dialog, which the actions cannot do alone. */
  onMove: () => void;
  /** Opens the form on the record. */
  onEdit: () => void;
  /** Opens the low-stock level of the record. */
  onStockAlert: () => void;
  /**
   * Called instead of `onDone` once the record is gone. The sheet closes
   * either way; the record's own page has to leave, because the address it
   * sits at no longer resolves.
   */
  onDeleted?: () => void;
  /**
   * The record stands in a system place, where stock is not counted: the
   * server refuses a unit added there, so it is not offered. Move brings it
   * back to a shelf first.
   */
  inVirtualPlace?: boolean;
}

/**
 * What a reader can do to a product.
 *
 * The product card a list opens and the header of the product's own page both
 * read this hook, which keeps each action's words and rules the same in the
 * two places.
 *
 * Every one of them changes the record, so an account holding `items:read`
 * alone is offered none. Asking here rather than in the two consumers is what
 * keeps them from disagreeing: a card and a detail page that answer the same
 * question differently is how a reader learns that the answer is arbitrary.
 *
 * Delete asks a second question, because the API does: `PUT` and the quantity
 * moves are `items:write`, while `DELETE` is `items:delete` — a key built-in
 * roles grant only to the administrator. Topping up a shelf and erasing the
 * record are different rights, so the discard action is offered only with the
 * second.
 */
export function useItemQuickActions(
  item: Item,
  {
    onDone,
    onMove,
    onEdit,
    onStockAlert,
    onDeleted,
    inVirtualPlace = false,
  }: Options,
) {
  // Without "equipment": naming it would fetch that module's catalog for every
  // record, switched on or not. An asset's one key asks for it itself.
  const { t } = useTranslation(["labels", "common", "items"]);
  const canWrite = useCanWrite("items");
  const canReadLocations = useCanReadLocations();
  const canDelete = useHasPermission("items:delete");
  const isEquipmentItem = isEquipmentRecord(item);
  const [isDeleteDialogOpen, setDeleteDialogOpen] = React.useState(false);

  const stockExit = useStockExit();
  const deleteItemMutation = useDeleteItem();
  const { addOne, isPending: isAdding } = useAddOneUnit();
  const { bringBack, isPending: isBringingBack } = useBringBackItem();
  const canBringBack = inVirtualPlace && emptiedFromId(item) !== null;

  // One question for taking stock off a record, wherever the button stands:
  // the amount-and-reason dialog, so the reader can say how much leaves and
  // why.
  const [isConsumeDialogOpen, setConsumeDialogOpen] = React.useState(false);
  const consume = () => setConsumeDialogOpen(true);

  const confirmConsume = async (
    quantity: number,
    reason: string,
    notes?: string,
    said?: SaidAmount,
  ) => {
    // Awaited by the dialog, which stays open on a refusal and says why. The
    // exit routes a disposal reason to discard and says the result back, as
    // the product list does.
    try {
      await stockExit.mutateAsync(item.id, quantity, reason, notes, said);
    } catch (error: unknown) {
      logger.error("Consume error:", error);
      throw error;
    }
    setConsumeDialogOpen(false);
    onDone();
  };

  /** The record is deleted, and the reason dialog says so. */
  const confirmDelete = async (reason: string, notes: string) => {
    // Awaited rather than fired: the dialog closes on the way out of a delete
    // that happened, and stays put — reason and note intact — on one that did
    // not, so the two outcomes look different.
    try {
      await deleteItemMutation.mutateAsync({ itemId: item.id, reason, notes });
    } catch (error: unknown) {
      logger.error("Delete error:", error);
      throw error;
    }
    setDeleteDialogOpen(false);
    toast.success(
      t(
        isEquipmentItem
          ? "items:messages.assetDisposed"
          : "items:messages.itemDeleted",
      ),
    );
    (onDeleted ?? onDone)();
  };

  const oneUnit = oneUnitOf(t, item);

  const actions: ItemQuickAction[] = (
    canWrite
      ? [
          // Non-equipment only: consume
          !isEquipmentItem && {
            id: "consume",
            // Names one unit only where the dialog opens on one.
            label: removeTriggerLabel(t, item),
            icon: Minus,
            onClick: consume,
            isLoading: stockExit.isPending,
            disabled: (toAmount(item.quantity) ?? 0) <= 0,
          },
          // One serial number names one unit, and an asset is one unit of the
          // register; neither takes a second from a row or a page. The word
          // "return" belongs to the asset page's check-in, which records the
          // assignment a unit added here would not.
          canBringBack &&
            !isEquipmentItem && {
              id: "bring_back",
              label: t("items:quickActions.bringBack"),
              icon: RotateCcw,
              onClick: () => bringBack(item, onDone),
              isLoading: isBringingBack,
            },
          !inVirtualPlace &&
            !isEquipmentItem &&
            !item.serial_number && {
              id: "add_one",
              label: t("items:quickActions.addOne", { amount: oneUnit }),
              icon: Plus,
              onClick: () => addOne(item.id, onDone),
              isLoading: isAdding,
            },
          // A move is a choice of location.
          canReadLocations && {
            id: "move",
            label: t("items:quickActions.move"),
            icon: ArrowLeftRight,
            onClick: onMove,
          },
          {
            id: "stock_alert",
            label: t("items:setStockAlert"),
            icon: Bell,
            onClick: onStockAlert,
          },
          {
            id: "edit",
            label: t("common:actions.edit"),
            icon: Edit2,
            onClick: onEdit,
          },
          // Adding to a shopping list belongs to the shopping_lists module, which
          // contributes it through the `quick_action_extra` slot. Core kept its own
          // copy of the same action, so the sheet offered it twice — and offered it
          // at all on an installation without the module.
          // Equipment actions are not offered here. "Check out" and "Decommission"
          // belong to the asset's own detail page, where they ask what they need
          // to ask; a button named after a movement that opens a form is worse
          // than no button, because it reads as though the movement was recorded.
          canDelete && {
            id: "discard",
            label: isEquipmentItem
              ? t("equipment:actions.dispose")
              : t("items:quickActions.delete"),
            icon: Trash2,
            danger: true,
            // The same dialog the list and the edit modal open: taking
            // something off the shelf is one question, with one answer sheet.
            onClick: () => setDeleteDialogOpen(true),
            isLoading: deleteItemMutation.isPending,
          },
        ]
      : []
  ).filter(Boolean) as ItemQuickAction[];

  // The vocabulary above switches with the record's category: an asset is
  // returned and disposed, a product is topped up and deleted. The switch
  // reads as arbitrary on the one screen where both kinds of record live, so
  // the note travels with the actions and says why they sound different —
  // and stays away from an account offered none of them.
  const vocabularyNote =
    isEquipmentItem && actions.length > 0
      ? t("items:quickActions.equipmentNote")
      : null;

  return {
    actions,
    vocabularyNote,
    consumeDialog: {
      item: isConsumeDialogOpen ? item : null,
      onConfirm: confirmConsume,
      onCancel: () => setConsumeDialogOpen(false),
    },
    deleteDialog: {
      open: isDeleteDialogOpen,
      isEquipment: isEquipmentItem,
      onConfirm: confirmDelete,
      onCancel: () => setDeleteDialogOpen(false),
    },
  };
}
