import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { unitLabel } from "@/lib/i18nHelpers";
import type { PickingItem } from "@/modules/recipes/types/core";
import { fmtQty } from "../utils";

/** The quantity columns keep three decimals. */
const toStep = (value: number) => Math.round(value * 1000) / 1000;

/**
 * The cook takes more or less than the recipe says. The field opens on what
 * the line still needs, so the recipe's amount is the proposal and what is
 * typed over it is what leaves the shelf.
 */
function PickingAmountForm({
  item,
  onTake,
  onClose,
}: {
  item: PickingItem;
  onTake: (quantity: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  const needed = toStep(
    Math.max(0, item.quantity_to_pick - (item.quantity_picked ?? 0)),
  );
  const [value, setValue] = useState(String(needed));
  const amount = toStep(Number(value));
  const valid = Number.isFinite(amount) && amount > 0;
  const uom = item.uom_symbol ? unitLabel(t, item.uom_symbol) : "";
  // The sheet would focus its close button; the amount is what is asked for.
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  return (
    <form
      className="flex flex-col min-h-0"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onTake(String(amount));
      }}
    >
      <SheetHeader title={item.name} onClose={onClose} />
      <SheetBody className="p-5 space-y-3">
        <p className="text-sm text-on-secondary">
          {t("picking.amount.proposed", {
            quantity: fmtQty(needed),
            uom,
          })}
        </p>
        <Input
          ref={inputRef}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          label={
            uom
              ? t("picking.amount.label_with_unit", { uom })
              : t("picking.amount.label")
          }
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common:form.cancel")}
          </Button>
          <Button type="submit" disabled={!valid}>
            {t("picking.amount.take")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </form>
  );
}

/** Asked over the picking list, for the line the cook wants to change. */
export function PickingAmountSheet({
  item,
  onTake,
  onClose,
}: {
  item: PickingItem | null;
  onTake: (item: PickingItem, quantity: string) => void;
  onClose: () => void;
}) {
  if (!item) return null;
  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal-nested"
      maxWidth="sm"
      aria-label={item.name}
    >
      <PickingAmountForm
        item={item}
        onTake={(quantity) => {
          onClose();
          onTake(item, quantity);
        }}
        onClose={onClose}
      />
    </Sheet>
  );
}
