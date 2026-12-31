import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { PickingItem } from "@/modules/recipes/types/core";
import { unitLabel } from "@/lib/i18nHelpers";
import { fmtQty, isPickingItemPartial, takenName } from "../utils";

/** What a partly picked list leaves short, by ingredient, named before the
 * cooking is saved. */
function ShortfallList({ items, t }: { items: PickingItem[]; t: TFunction }) {
  if (items.length === 0) return null;
  return (
    <ul className="list-disc list-inside text-sm text-on-secondary space-y-1">
      {items.map((item) => (
        <li key={item.ingredient_id}>
          {takenName(item)} —{" "}
          {t("picking.partial_remaining", {
            quantity: fmtQty(
              Math.max(0, item.quantity_to_pick - (item.quantity_picked ?? 0)),
            ),
            uom: unitLabel(t, item.uom_symbol),
          })}
        </li>
      ))}
    </ul>
  );
}

/** The finish button's question: whether every line is in and, when not, that
 * the rest stays behind. */
function completeMessage(
  t: TFunction,
  pickedAny: boolean,
  allPicked: boolean,
  partialCount: number,
  pickedCount: number,
  trackableCount: number,
): string {
  if (!pickedAny) return t("picking.completeZeroConfirmMessage");
  if (allPicked) return t("picking.completeAllConfirmMessage");
  if (partialCount > 0) return t("picking.completePartialConfirmMessage");
  return t("picking.completeConfirmMessage", {
    picked: pickedCount,
    total: trackableCount,
  });
}

interface Props {
  open: boolean;
  /** The lines there is something to collect for; skipped ones are left out. */
  items: PickingItem[];
  /** Lines with their whole requirement collected. */
  pickedCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PickingCompleteConfirm({
  open,
  items,
  pickedCount,
  onCancel,
  onConfirm,
}: Props) {
  const { t } = useTranslation(["recipes", "common"]);
  const pickedAny = items.some((i) => i.status === "picked");
  const partialItems = items.filter(isPickingItemPartial);
  // A session that picked everything has nothing left to skip, so it gets no
  // warning about the remainder.
  const allPicked =
    items.length > 0 &&
    items.every((i) => i.status === "picked" && !isPickingItemPartial(i));

  return (
    <ConfirmDialog
      open={open}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={
        !pickedAny
          ? t("picking.completeZeroConfirmTitle")
          : t("picking.completeConfirmTitle")
      }
      message={completeMessage(
        t,
        pickedAny,
        allPicked,
        partialItems.length,
        pickedCount,
        items.length,
      )}
      confirmLabel={t("picking.complete")}
      cancelLabel={t("common:form.cancel")}
      variant={!pickedAny || partialItems.length > 0 ? "warning" : "default"}
    >
      <ShortfallList items={partialItems} t={t} />
    </ConfirmDialog>
  );
}
