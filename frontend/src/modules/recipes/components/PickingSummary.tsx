import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { unitLabel } from "@/lib/i18nHelpers";
import type { PickingItem } from "@/modules/recipes/types/core";
import { fmtQty, isPickingItemPartial, takenName } from "../utils";

interface Props {
  recipeName: string;
  /** The checklist as it stood when the session closed. */
  items: PickingItem[];
  onDone: () => void;
}

/** What a finished picking took off the shelf, and what it left there. */
export default function PickingSummary({ recipeName, items, onDone }: Props) {
  const { t } = useTranslation(["recipes", "common"]);
  const taken = items.filter((item) => item.status === "picked");
  const notTaken = items.filter(
    (item) => item.status !== "picked" && item.status !== "skipped",
  );
  const amount = (quantity: number, uom: string | null) =>
    `${fmtQty(quantity)} ${unitLabel(t, uom)}`;

  return (
    <Sheet
      open
      onClose={onDone}
      zIndex="modal"
      maxWidth="md"
      aria-label={t("picking.summary_title")}
    >
      <SheetHeader title={t("picking.summary_title")} onClose={onDone} />
      <SheetBody className="p-5 space-y-4">
        <p className="text-sm text-on-secondary">{recipeName}</p>
        <ul className="divide-y divide-border">
          {taken.map((item) => (
            <li
              key={item.ingredient_id}
              className="flex items-baseline justify-between gap-3 py-2 text-sm"
            >
              <span className="min-w-0 break-words text-on">
                {takenName(item)}
                {item.substitute_name && (
                  <span className="block text-xs text-on-muted">
                    {t("substitutes.instead_of", { name: item.name })}
                  </span>
                )}
                {isPickingItemPartial(item) && (
                  <span className="block text-xs text-on-warning">
                    {t("picking.partial_remaining", {
                      quantity: fmtQty(
                        item.quantity_to_pick - (item.quantity_picked ?? 0),
                      ),
                      uom: unitLabel(t, item.uom_symbol),
                    })}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap font-medium tabular-nums">
                {amount(item.quantity_picked ?? 0, item.uom_symbol)}
              </span>
            </li>
          ))}
        </ul>
        {notTaken.length > 0 && (
          <p className="text-sm text-on-secondary">
            {t("picking.summary_not_taken")}{" "}
            {notTaken.map(takenName).join(", ")}
          </p>
        )}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button onClick={onDone}>{t("common:actions.close")}</Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
