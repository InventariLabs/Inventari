import { useEffect, useRef } from "react";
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
import { fmtQty, takenName } from "../utils";

/** The quantity columns keep three decimals. */
const toStep = (value: number) => Math.round(value * 1000) / 1000;

/** What the line still needs. */
export const amountNeeded = (item: PickingItem) =>
  toStep(Math.max(0, item.quantity_to_pick - (item.quantity_picked ?? 0)));

interface AmountProps {
  item: PickingItem;
  value: string;
  onChange: (value: string) => void;
  /** Why the last press took nothing. */
  error?: string;
  isLoading: boolean;
  onTake: (quantity: string) => void;
  onClose: () => void;
}

/**
 * The cook takes more or less than the recipe says. The field opens on what the
 * line still needs, and what is typed over it leaves the shelf.
 */
function PickingAmountForm({
  item,
  value,
  onChange,
  error,
  isLoading,
  onTake,
  onClose,
}: AmountProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const needed = amountNeeded(item);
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
        if (valid && !isLoading) onTake(String(amount));
      }}
    >
      <SheetHeader title={takenName(item)} onClose={onClose} />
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
          onChange={(e) => onChange(e.target.value)}
        />
        {error && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 px-3 py-2 text-sm text-on-danger"
          >
            {error}
          </p>
        )}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common:form.cancel")}
          </Button>
          <Button type="submit" disabled={!valid} isLoading={isLoading}>
            {t("picking.amount.take")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </form>
  );
}

/** Asked over the picking list, for the line the cook wants to change. */
export function PickingAmountSheet({
  asked,
  isLoading,
}: {
  asked: Omit<AmountProps, "isLoading"> | null;
  isLoading: boolean;
}) {
  if (!asked) return null;
  return (
    <Sheet
      open
      onClose={asked.onClose}
      zIndex="modal-nested"
      maxWidth="sm"
      aria-label={takenName(asked.item)}
    >
      <PickingAmountForm {...asked} isLoading={isLoading} />
    </Sheet>
  );
}
