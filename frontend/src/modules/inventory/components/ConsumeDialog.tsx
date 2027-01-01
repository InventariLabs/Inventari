import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { MapPin } from "lucide-react";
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
  /** Which record the amount leaves, where the screen behind lists several. */
  takenFrom?: { place: string; details: string };
  /**
   * A returned promise keeps the dialog open until it settles, keeping quantity and
   * reason on failure (see ConfirmDialog).
   */
  /**
   * `quantity` is in the record's unit; `said` is set when the reader picked another,
   * for the request and confirmation.
   */
  onConfirm: (
    quantity: number,
    reason: string,
    notes?: string,
    said?: SaidAmount,
  ) => unknown;
  onCancel: () => void;
}

/** What may leave: stock a document holds is not offered, where the record states it. */
const freeQuantity = (item: Item | null) =>
  Number(item?.available_quantity ?? item?.quantity);

/** The most one removal takes, in the entry unit: nothing where nothing is free. */
const mostOf = (free: number, step: number) =>
  free > 0 ? Math.max(free, step) : 0;

/** Why more than `max` cannot leave: the shelf holds no more, or the rest is reserved. */
const aboveMessage = (
  t: TFunction<["items", "common"]>,
  item: Item,
  max: string,
) =>
  freeQuantity(item) < Number(item.quantity)
    ? t("items:consumeDialog.aboveFree", { max })
    : t("items:consumeDialog.aboveAvailable", { max });

/** The shelf the amount leaves, and what tells its record from the others. */
function TakenFrom({ from }: { from: ConsumeDialogProps["takenFrom"] }) {
  if (!from) return null;
  return (
    <div className="flex items-start gap-1.5 text-sm text-on">
      <MapPin
        size={14}
        className="mt-1 shrink-0 text-on-muted"
        aria-hidden="true"
      />
      <div className="min-w-0 break-words">
        <p className="font-medium">{from.place}</p>
        {from.details && <p className="text-on-secondary">{from.details}</p>}
      </div>
    </div>
  );
}

export function ConsumeDialog({
  open,
  item,
  takenFrom,
  onConfirm,
  onCancel,
}: ConsumeDialogProps) {
  const { t } = useTranslation(["items", "common"]);
  // "" is the cleared field every manual entry passes through; bounds apply at the
  // request, not while typing. Opens on 1, or on all there is when under 1 (a 0.5 kg
  // record would open on an error); grams and millilitres open empty, as one is not an
  // amount anybody takes.
  const [quantity, setQuantity] = useState<number | "">(() => {
    const available = freeQuantity(item);
    if (available > 0 && available < 1) return available;
    return asksForRemoveAmount(item) ? "" : 1;
  });
  const [reason, setReason] = useState("USED");
  const [notes, setNotes] = useState("");
  // Picking another unit keeps the typed number, as the pack dialog does.
  const unit = useRemovalUnit(item);
  // The unit's step is the smallest amount that can leave (1 piece, 0.001 g); never
  // floor to a whole unit.
  const precision = useUomPrecision(unit.id);
  const recordPrecision = useUomPrecision(item?.uom_id);
  const stepCheck = useQuantityStepCheck();

  if (!item) return null;

  // "Other" says nothing alone, so a note is required, as in the delete dialog.
  const needsNote = reason === "OTHER";
  const canConfirm = !needsNote || notes.trim() !== "";

  const available = freeQuantity(item);
  const maxQuantity = mostOf(unit.fromRecord(available), precision.min);
  // Send what was typed, never clamped: an impossible value is said aloud and the
  // button disabled.
  const requested = typeof quantity === "number" ? quantity : NaN;
  const leaving = unit.toRecord(requested);
  // The field itself reports step errors; the dialog adds the stock bound and, for
  // another unit, whether the record's unit can hold the amount.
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
    rangeError = aboveMessage(t, item, amount(maxQuantity));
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
        // The wire sends exact text ("6.600") that i18next would print as is, so format
        // it and resolve the unit word.
        quantity: formatQuantityValue(available, item.uom?.rounding),
        uom: unitLabel(t, item.uom?.symbol),
      })}
      confirmLabel={
        // The button names the typed amount; an empty field names none rather than
        // "Remove 0".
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
        <TakenFrom from={takenFrom} />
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
