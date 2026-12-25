import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Edit2 } from "lucide-react";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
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
 * On a phone the bar adds a unit, or brings a used-up record back, with taking
 * stock off beside it. A record that offers neither has no step that is due.
 */
const DUE: Record<string, PageAction["role"]> = {
  add_one: "next",
  bring_back: "next",
  consume: "second",
};

/**
 * The product page's actions, in the page header: the stock actions the sheet
 * over the list offers, then Edit, the page's main action, and the
 * destructive one last, behind a divider (UI_GUIDELINES §2.13a, §11.4). They
 * are the app's ordinary buttons; the coloured bars belong to the sheet.
 *
 * On a phone the list's row has no menu of its own, so the stock alert is
 * set from here; from `md` up the list's row offers it.
 *
 * The component owns the actions and the dialogs they open, which cover the
 * whole page from inside the header: consume and delete render in a portal,
 * the move sheet as a fixed overlay. The page
 * hands the shell this element once per record, and a pending press
 * re-renders it here rather than re-setting the header on every render.
 *
 * Every action writes, so the component asks for itself and offers nothing to
 * an account that cannot write, wherever it is mounted.
 */
export function ItemDetailActions({
  item,
  inVirtualPlace,
  onEdit,
  onDeleted,
}: ItemDetailActionsProps) {
  const { t } = useTranslation(["common", "items"]);
  const canWrite = useCanWrite("items");
  const [moving, setMoving] = useState(false);
  const [alerting, setAlerting] = useState(false);
  const { actions, deleteDialog, consumeDialog } = useItemQuickActions(item, {
    onDone: () => {},
    onMove: () => setMoving(true),
    onDeleted,
    inVirtualPlace,
  });
  if (!canWrite) return null;
  const offered = actions.map((action): PageAction => ({
    id: action.id,
    label: action.label,
    icon: <action.icon size={16} />,
    role: DUE[action.id],
    variant: action.danger ? "ghostDanger" : "outline",
    destructive: action.danger,
    separated: action.danger,
    isLoading: action.isLoading,
    disabled: action.disabled,
    onSelect: action.onClick,
  }));
  const edit: PageAction = {
    id: "edit",
    label: t("common:actions.edit"),
    icon: <Edit2 size={16} />,
    variant: "primary",
    onSelect: onEdit,
  };
  const stockAlert: PageAction = {
    id: "stock_alert",
    label: t("items:stockAlert"),
    icon: <Bell size={16} />,
    only: "phone",
    onSelect: () => setAlerting(true),
  };
  // Stock alert and Edit stand before the destructive action, which keeps the
  // far end.
  const firstDanger = offered.findIndex((action) => action.destructive);
  offered.splice(
    firstDanger < 0 ? offered.length : firstDanger,
    0,
    stockAlert,
    edit,
  );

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
