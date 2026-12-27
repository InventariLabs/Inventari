import { useState } from "react";
import { Merge } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
import { MergeProductSheet } from "@/modules/inventory/components/MergeProductSheet";
import { MoveItemModal } from "@/modules/inventory/components/MoveItemModal";
import ThresholdQuickSetSheet from "@/modules/inventory/components/ThresholdQuickSetSheet";
import { useItemQuickActions } from "@/modules/inventory/hooks/useItemQuickActions";
import { PageActions, type PageAction } from "@/module-sdk";
import type { Item } from "@/types";

interface ItemDetailActionsProps {
  item: Item;
  /** The record stands in a system place, where no unit can be added. */
  inVirtualPlace: boolean;
  onEdit: () => void;
  /** The record is gone, and the address of its page with it. */
  onDeleted: () => void;
}

/**
 * On a phone the bar adds a unit or brings a used-up record back, with removing stock
 * beside it. A record offering neither has no due step.
 */
const DUE: Record<string, PageAction["role"]> = {
  add_one: "next",
  bring_back: "next",
  consume: "second",
};

/**
 * The product page's header actions: the card's own, from the same definition, with
 * Edit as the main action and the destructive one last, behind a divider (UI_GUIDELINES
 * §2.13a, §11.4). "Product details" is only on the card, since it leads here.
 *
 * The component owns the dialogs too (consume and delete portal out, the move sheet is
 * a fixed overlay); the page passes this element once per record, so a pending press
 * re-renders here rather than re-setting the header.
 *
 * Every action writes, so it checks access itself and offers nothing to a read-only
 * account.
 */
export function ItemDetailActions({
  item,
  inVirtualPlace,
  onEdit,
  onDeleted,
}: ItemDetailActionsProps) {
  const { t } = useTranslation("items");
  const canWrite = useCanWrite("items");
  const canDelete = useHasPermission("items:delete");
  const [moving, setMoving] = useState(false);
  const [alerting, setAlerting] = useState(false);
  const [merging, setMerging] = useState(false);
  const { actions, deleteDialog, consumeDialog } = useItemQuickActions(item, {
    onDone: () => {},
    onMove: () => setMoving(true),
    onDeleted,
    inVirtualPlace,
    onEdit,
    onStockAlert: () => setAlerting(true),
  });
  if (!canWrite) return null;
  const offered = actions.map((action): PageAction => ({
    id: action.id,
    label: action.label,
    icon: <action.icon size={16} />,
    role: DUE[action.id],
    variant: action.danger
      ? "ghostDanger"
      : action.id === "edit"
        ? "primary"
        : "outline",
    destructive: action.danger,
    separated: action.danger,
    isLoading: action.isLoading,
    disabled: action.disabled,
    onSelect: action.onClick,
  }));
  // A product of the shared catalogue belongs to every organization.
  const ownProductId = item.template?.organization_id ? item.template_id : null;
  if (canDelete && ownProductId) {
    const last = offered.findIndex((action) => action.destructive);
    offered.splice(last < 0 ? offered.length : last, 0, {
      id: "merge",
      label: t("merge.action"),
      icon: <Merge size={16} />,
      folded: true,
      onSelect: () => setMerging(true),
    });
  }
  return (
    <>
      <PageActions size="default" actions={offered} />

      <ConsumeDialog
        key={consumeDialog.item?.id ?? "closed"}
        open={consumeDialog.item !== null}
        item={consumeDialog.item}
        onConfirm={consumeDialog.onConfirm}
        onCancel={consumeDialog.onCancel}
      />

      <DeleteReasonDialog
        key={String(deleteDialog.open)}
        open={deleteDialog.open}
        itemName={item.name}
        itemId={item.id}
        isEquipment={deleteDialog.isEquipment}
        onConfirm={deleteDialog.onConfirm}
        onCancel={deleteDialog.onCancel}
      />

      {alerting && (
        <ThresholdQuickSetSheet
          item={item}
          onClose={() => setAlerting(false)}
        />
      )}

      {merging && ownProductId && (
        <MergeProductSheet
          productId={ownProductId}
          productName={item.name}
          onClose={() => setMerging(false)}
        />
      )}

      {moving && (
        <MoveItemModal
          item={item}
          onClose={() => setMoving(false)}
          onSuccess={() => setMoving(false)}
        />
      )}
    </>
  );
}
