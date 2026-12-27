import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { QuantityInput } from "@/components/ui/QuantityInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  quantityStepMessage,
  useQuantityStepCheck,
  useUomPrecision,
} from "@/hooks/useUomPrecision";
import { formatQuantity, formatQuantityValue } from "@/utils/formatters";
import {
  CONSUMPTION_REASONS,
  reasonLabelKey,
} from "@/modules/inventory/constants/stockReasons";
import type { Item } from "@/types";
import { unitLabel } from "@/lib/i18nHelpers";
import { useRemovalUnit } from "../hooks/useRemovalUnit";
import { asksForRemoveAmount, type SaidAmount } from "../lib/removeAmount";

interface ConsumeDialogProps {
  open: boolean;
  item: Item | null;
  /**
   * Returning a promise keeps the dialog open until the change settles, and
   * keeps the quantity and reason as typed when it fails — see ConfirmDialog.
   */
  /**
   * `quantity` is in the record's unit. `said` comes with it where the reader
   * picked another one: the request and the confirmation speak in that.
   */
  onConfirm: (
    quantity: number,
    reason: string,
    notes?: string,
    said?: SaidAmount,
  ) => unknown;
  onCancel: () => void;
}

export function ConsumeDialog({
  open,
  item,
  onConfirm,
  onCancel,
}: ConsumeDialogProps) {
  const { t } = useTranslation(["items", "common"]);
  // "" is the cleared field, a state every manual entry passes through — the
  // same bargain DefaultServingsField strikes. Bounds are applied where the
  // request is made, not at the typing event.
  // It opens on one unit, or on everything there is when that is less than
  // one: a 0.5 kg record would otherwise open on "There is only 0.5 kg" with
  // the button off, before the reader typed anything. A record counted in
  // grams or millilitres opens empty: one of them is not an amount anybody
  // takes, and the button would offer to send it.
  const [quantity, setQuantity] = useState<number | "">(() => {
    const available = Number(item?.quantity);
    if (available > 0 && available < 1) return available;
    return asksForRemoveAmount(item) ? "" : 1;
  });
  const [reason, setReason] = useState("USED");
  const [notes, setNotes] = useState("");
  // Picking another unit keeps the typed number, as the pack dialog does; the
  // button names what will leave.
  const unit = useRemovalUnit(item);
  // The unit's own step is the smallest amount that can leave a shelf: 1 for
  // a piece, 0.001 for a gram. This dialog used a floor of one whole unit for
  // every unit of measure, so half a kilogram could not be taken off — 0.5
  // was raised to 1 without a word and a whole kilogram left the shelf.
  const precision = useUomPrecision(unit.id);
  const recordPrecision = useUomPrecision(item?.uom_id);
  const stepCheck = useQuantityStepCheck();

  if (!item) return null;

  // "Other" is the one answer that says nothing on its own. The note is what
  // makes it an answer, so it is asked for and required — the same bargain
  // the delete dialog already strikes.
  const needsNote = reason === "OTHER";
  const canConfirm = !needsNote || notes.trim() !== "";

  const available = Number(item.quantity);
  const maxQuantity = Math.max(unit.fromRecord(available), precision.min);
  // What the reader typed, never a number quietly put in its place. A value
  // the shelf cannot honour is said out loud and the button stops offering
  // to send it; it never clamps the request to min(max(requested, 1), max),
  // which would send "0,5" as 1.
  const requested = typeof quantity === "number" ? quantity : NaN;
  const leaving = unit.toRecord(requested);
  // Below the step and off the step are the unit's own verdicts, and the
  // field says them itself; what is left for this dialog is its own bound —
  // there is only so much on the shelf — and, for another unit, whether the
  // record's unit can hold what the amount comes to.
  const unitError = stepCheck(quantity, { uomId: unit.id });
  const amount = (value: number) =>
    formatQuantity(value, unitLabel(t, unit.symbol), unit.rounding);
  const aboveAvailable = Number.isFinite(requested) && requested > maxQuantity;
  const notHeld =
    unit.other !== null &&
    leaving !== available &&
    quantityStepMessage(leaving, recordPrecision, t) !== "";
  let rangeError = "";
  if (aboveAvailable) {
    rangeError = t("items:consumeDialog.aboveAvailable", {
      max: amount(maxQuantity),
    });
  } else if (notHeld) {
    rangeError = t("items:consumeDialog.notHeld", {
      amount: amount(requested),
      step: formatQuantity(
        recordPrecision.step,
        unitLabel(t, item.uom?.symbol),
        item.uom?.rounding,
      ),
    });
  }
  const quantityReady =
    Number.isFinite(requested) &&
    !aboveAvailable &&
    !notHeld &&
    unitError === "";

  const handleConfirm = () => {
    const note = notes.trim() || undefined;
    if (!unit.other) return onConfirm(requested, reason, note);
    return onConfirm(leaving, reason, note, {
      quantity: requested,
      uomId: unit.other.id,
      symbol: unit.other.symbol,
      rounding: unit.other.rounding,
    });
  };

  return (
    <ConfirmDialog
      open={open}
      title={t("items:consumeDialog.title")}
      message={t("items:consumeDialog.description", {
        name: item.name,
        // The wire sends a quantity as exact text ("6.600"), and i18next
        // interpolates a string as it stands — so a Polish sentence carried
        // an English decimal point and the unit's trailing zeros. The unit's
        // word goes through the resolver for the same reason.
        quantity: formatQuantityValue(item.quantity, item.uom?.rounding),
        uom: unitLabel(t, item.uom?.symbol),
      })}
      confirmLabel={
        // The button names the amount that will leave — the one that was
        // typed, since nothing is substituted for it any more. With the
        // field empty there is no amount to name, and a button reading
        // "Remove 0" would be naming one.
        Number.isFinite(requested)
          ? t("items:consumeDialog.confirmAmount", {
              quantity: amount(requested),
            })
          : t("items:consumeDialog.confirmNoAmount")
      }
      cancelLabel={t("common:actions.cancel")}
      variant="warning"
      confirmDisabled={!canConfirm || !quantityReady}
      onConfirm={handleConfirm}
      onCancel={onCancel}
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2">
          <QuantityInput
            wrapperClassName="flex-1"
            label={t("items:consumeDialog.quantityLabel")}
            uomId={unit.id}
            unitShownBeside={unit.units.length > 1}
            max={maxQuantity}
            value={quantity}
            error={rangeError}
            onChange={(e) => {
              const next = e.target.value.trim();
              const parsed = Number(next);
              setQuantity(next === "" || Number.isNaN(parsed) ? "" : parsed);
            }}
          />
          {unit.units.length > 1 && (
            <NativeSelect
              wrapperClassName="w-28"
              label={t("items:packs.unit")}
              value={unit.id ?? ""}
              onChange={(e) => unit.pick(e.target.value)}
            >
              {unit.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {unitLabel(t, u.symbol)}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
        <NativeSelect
          label={t("items:consumeDialog.reasonLabel")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        >
          {CONSUMPTION_REASONS.map((value) => (
            <option key={value} value={value}>
              {t(reasonLabelKey(value))}
            </option>
          ))}
        </NativeSelect>
        {needsNote && (
          <Input
            label={t("items:consumeDialog.notesLabel")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("items:consumeDialog.notesPlaceholder")}
            data-testid="consume-notes"
            autoFocus
          />
        )}
      </div>
    </ConfirmDialog>
  );
}
