import { useTranslation } from "react-i18next";
import {
  Bell,
  CircleMinus,
  Edit2,
  Move,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import Button from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { isInVirtualPlace } from "@/modules/shared/lib/storageUsage";
import { toAmount } from "@/utils/formatters";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import type { Item, StorageLocationSummary } from "@/types";
import { oneUnitOf } from "../../hooks/useAddOneUnit";
import { emptiedFromId } from "../../lib/emptiedFrom";
import { removeTriggerWords } from "../../lib/removeAmount";

interface ItemActionsSheetProps {
  item: Item;
  open: boolean;
  onClose: () => void;
  /** The row's stock actions, spelled out for the finger a tooltip never reaches. */
  onConsume: (itemId: string) => void;
  onAddOne: (itemId: string) => void;
  onBringBack?: (itemId: string) => void;
  onEdit: (item: Item) => void;
  onMove: (item: Item) => void;
  onSetThreshold: (item: Item) => void;
  onDelete?: (itemId: string) => void;
  /** Where the record stands: in a system place no unit can be added. */
  storages?: StorageLocationSummary[];
  /** Whether to offer any of them — edit, move and the alert all write. */
  canWrite?: boolean;
  /** Whether Delete may be offered — the API checks `items:delete` for it. */
  canDelete?: boolean;
  /** Whether to offer Move, which picks from the list of locations. */
  canMove?: boolean;
}

/**
 * The per-row ⋮ opens this sheet. Order is safest
 * first; Delete sits below a divider and carries its danger in the label
 * colour (ghostDanger, UI_GUIDELINES §2.13a), and routes through the page's
 * ConfirmDialog rather than deleting on tap.
 *
 * No "Product details": the card itself opens the product page. The stock
 * actions have two doors: the row carries them as icons — check circle, + —
 * whose words live in a tooltip no finger ever sees, so the menu spells the
 * same actions out. Reading what a tap does to the stock is worth a second
 * door.
 *
 * "Move" is here because it was nowhere: the sheet that changes an item's
 * location was written, tested and never opened by anything, leaving bulk edit
 * on a single selected row as the only way to move one item.
 */
export default function ItemActionsSheet({
  item,
  open,
  onClose,
  onConsume,
  onAddOne,
  onBringBack,
  onEdit,
  onMove,
  onSetThreshold,
  onDelete,
  storages,
  canWrite = true,
  canDelete = canWrite,
  canMove = true,
}: ItemActionsSheetProps) {
  const { t } = useTranslation(["items", "common", "labels"]);
  const oneUnit = oneUnitOf(t, item);
  // An asset, or a record a serial number names as one unit, takes no second
  // unit; the row's + is hidden for the same two reasons.
  const inVirtualPlace = isInVirtualPlace(item.location_id, storages);
  const noAddedUnit =
    inVirtualPlace || isEquipmentRecord(item) || Boolean(item.serial_number);
  const canBringBack =
    canWrite &&
    Boolean(onBringBack) &&
    inVirtualPlace &&
    (toAmount(item.quantity) ?? 0) <= 0 &&
    emptiedFromId(item) !== null &&
    !isEquipmentRecord(item);
  return (
    <Sheet open={open} onClose={onClose} aria-label={item.name}>
      {/* The name in aria-label is read to a screen reader; the reader
          looking at the screen had nothing. Three rows can share one name,
          so the sheet says whose it is — the row that opened it. */}
      <SheetHeader title={item.name} onClose={onClose} />
      <SheetBody className="flex flex-col gap-2 p-2">
        {canWrite && (
          <>
            {/* The same words the row's icons carry in their names and
                tooltips — one vocabulary for the same two actions. */}
            <Button
              variant="ghost"
              className="w-full justify-start"
              leftIcon={<CircleMinus size={16} />}
              onClick={() => {
                onClose();
                onConsume(item.id);
              }}
            >
              {removeTriggerWords(t, item).label}
            </Button>
            {canBringBack && (
              <Button
                variant="ghost"
                className="w-full justify-start"
                leftIcon={<RotateCcw size={16} />}
                onClick={() => {
                  onClose();
                  onBringBack?.(item.id);
                }}
              >
                {t("items:quickActions.bringBack")}
              </Button>
            )}
            {!noAddedUnit && (
              <Button
                variant="ghost"
                className="w-full justify-start"
                leftIcon={<Plus size={16} />}
                onClick={() => {
                  onClose();
                  onAddOne(item.id);
                }}
              >
                {t("items:actions.addOneUnit", { amount: oneUnit })}
              </Button>
            )}
            <Button
              variant="ghost"
              className="w-full justify-start"
              leftIcon={<Edit2 size={16} />}
              onClick={() => {
                onClose();
                onEdit(item);
              }}
            >
              {t("items:actions.edit")}
            </Button>
            {canMove && (
              <Button
                variant="ghost"
                className="w-full justify-start"
                leftIcon={<Move size={16} />}
                onClick={() => {
                  onClose();
                  onMove(item);
                }}
              >
                {t("items:quickActions.move")}
              </Button>
            )}
            <Button
              variant="ghost"
              className="w-full justify-start"
              leftIcon={<Bell size={16} />}
              onClick={() => {
                onClose();
                onSetThreshold(item);
              }}
            >
              {t("items:setStockAlert")}
            </Button>
          </>
        )}
        {canDelete && onDelete && (
          <>
            <div aria-hidden="true" className="mx-2 h-px bg-border" />
            <Button
              variant="ghostDanger"
              className="w-full justify-start"
              leftIcon={<Trash2 size={16} />}
              onClick={() => {
                onClose();
                onDelete(item.id);
              }}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        )}
      </SheetBody>
    </Sheet>
  );
}
