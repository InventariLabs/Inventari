import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Edit2 } from "lucide-react";
import { PHONE_QUERY } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
import { MoveItemModal } from "@/modules/inventory/components/MoveItemModal";
import ThresholdQuickSetSheet from "@/modules/inventory/components/ThresholdQuickSetSheet";
import { useItemQuickActions } from "@/modules/inventory/hooks/useItemQuickActions";
import type { Item } from "@/types";

interface ItemDetailActionsProps {
  item: Item;
  /** The record stands in a system place, where no unit can be added. */
  inVirtualPlace: boolean;
  onEdit: () => void;
  /** The record is gone, and the address of its page with it. */
  onDeleted: () => void;
}

/** A label that does not fit half a phone takes a second line in its button. */
const PHONE_CELL = "max-sm:h-auto max-sm:min-h-11 max-sm:px-1.5 max-sm:py-2";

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
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { actions, deleteDialog, consumeDialog } = useItemQuickActions(item, {
    onDone: () => {},
    onMove: () => setMoving(true),
    onDeleted,
    inVirtualPlace,
  });
  if (!canWrite) return null;
  const regular = actions.filter((action) => !action.danger);
  const destructive = actions.filter((action) => action.danger);

  return (
    // Two even columns on a phone: left to wrap by their own widths, the
    // longer languages broke the buttons into ragged rows.
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
      {regular.map((action) => (
        <Button
          key={action.id}
          className={PHONE_CELL}
          variant="outline"
          leftIcon={<action.icon size={16} className="shrink-0" />}
          onClick={action.onClick}
          isLoading={action.isLoading}
          disabled={action.disabled}
        >
          {action.label}
        </Button>
      ))}
      {isPhone && (
        <Button
          className={PHONE_CELL}
          variant="outline"
          leftIcon={<Bell size={16} className="shrink-0" />}
          onClick={() => setAlerting(true)}
        >
          {t("items:stockAlert")}
        </Button>
      )}
      <Button
        className={PHONE_CELL}
        variant="primary"
        leftIcon={<Edit2 size={16} />}
        onClick={onEdit}
      >
        {t("common:actions.edit")}
      </Button>
      {destructive.length > 0 && (
        // On a phone the row wraps, and a divider alone left Delete a thumb's
        // width from Edit: it takes a line of its own, at the far end.
        <div className="col-span-2 flex basis-full justify-end gap-2 sm:basis-auto sm:items-center">
          <span
            aria-hidden="true"
            className="hidden sm:block w-px h-5 shrink-0 bg-border"
          />
          {destructive.map((action) => (
            <Button
              key={action.id}
              variant="ghostDanger"
              leftIcon={<action.icon size={16} />}
              onClick={action.onClick}
              isLoading={action.isLoading}
              disabled={action.disabled}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}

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
    </div>
  );
}
