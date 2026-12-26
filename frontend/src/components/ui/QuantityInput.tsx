import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input, type InputProps } from "@/components/ui/Input";
import {
  quantityStepMessage,
  useUomPrecision,
  useUomPrecisionBySymbol,
  useUomSymbol,
} from "@/hooks/useUomPrecision";
import { unitLabel } from "@/lib/i18nHelpers";

export interface QuantityInputProps extends Omit<
  InputProps,
  "type" | "step" | "min"
> {
  /**
   * UoM id resolves the step/precision constraints.
   * Falls back to permissive defaults (step="any") when null or undefined.
   */
  uomId?: string | null;
  /**
   * The unit's symbol, for a screen that has no id to hand. The WMS lines
   * carry `uom_symbol` and nothing else — the whole surface speaks in
   * symbols, down to the label beside the number. Ignored when `uomId` is
   * given.
   */
  uomSymbol?: string | null;
  /**
   * Floor this particular field allows, when its own domain reaches lower
   * than the unit's. The execution screen is the case: a line nobody has
   * received yet sits at zero, and zero is what "Clear" means there, while
   * the unit refuses a quantity that small anywhere one is *entered*; a
   * correction delta's lower bound is what the line executed and may sit
   * below zero. Defaults to the unit's own minimum, and the unit still
   * decides the step and the decimals.
   */
  min?: number;
  /**
   * The field names a record that may be an opened package, so it takes the
   * fraction below one that is left in it. Mirrors the server's
   * `allow_open_remainder`: a sealed record keeps the whole-number rule, and
   * a whole piece plus a fraction is still refused. Defaults to false.
   */
  allowOpenRemainder?: boolean;
  /**
   * A picker or a caption right beside the field names the unit, so the field
   * does not say it a second time.
   */
  unitShownBeside?: boolean;
  value: number | string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /**
   * The committed-value alternative to `onChange`, for callers whose state
   * is a number. It receives the number the text holds — or `null` while
   * the text holds none yet, which is every incomplete step of a fraction
   * being typed: a number input reports the half-typed "12." as an empty
   * string, and the caller that answered `onChange` with
   * `Number("") === 0` rewrote the field to "0" mid-typing, destroying the
   * dot the reader was still holding. While this prop is given
   * the field keeps the typed text itself and shows `value` again on blur —
   * or sooner, when the value moves while the text only repeats it — so
   * `onChange` is not called. The two props are mutually exclusive.
   */
  onQuantityChange?: (quantity: number | null) => void;
}

/**
 * Number input that enforces UoM quantity precision rules.
 *
 * - Prints the unit inside the field, unless `unitShownBeside`.
 * - Sets `step` and `min` attributes based on `uom.rounding`.
 * - Shows an inline validation error for fractional values when the UoM
 *   requires whole numbers (rounding >= 1), except the part below one for a
 *   caller that opts into `allowOpenRemainder`.
 * - Falls back to `step="any"` when the unit is absent or not yet loaded.
 *
 * The value it is *given* is checked too, not only the one somebody types:
 * a field showing a number its own `min` forbids has to say so, and `Input`
 * turns an error into `aria-invalid` plus a message a screen reader reaches.
 */
export function QuantityInput({
  uomId,
  uomSymbol,
  min,
  allowOpenRemainder = false,
  unitShownBeside = false,
  suffix,
  value,
  onChange,
  onQuantityChange,
  onBlur,
  error,
  ...props
}: QuantityInputProps) {
  const { t } = useTranslation("common");
  const byId = useUomPrecision(uomId);
  const bySymbol = useUomPrecisionBySymbol(uomSymbol);
  const unitPrecision = uomId ? byId : bySymbol;
  const symbol = useUomSymbol(uomId, uomSymbol);
  // The caller's floor wins where it is given, and the step and the
  // decimals stay the unit's.
  const precision = useMemo(
    () => (min === undefined ? unitPrecision : { ...unitPrecision, min }),
    [unitPrecision, min],
  );
  const [typedError, setTypedError] = useState<string>("");
  // The text of a field in committed-value mode, from the first change
  // until blur. Echoing the browser's report verbatim — including the empty
  // one of a half-typed fraction — is what lets React leave the input's
  // editing buffer alone; rewriting it to a number would eat the
  // dot. `null` means nobody is typing: the field shows `value`.
  const [draft, setDraft] = useState<string | null>(null);
  const ownsTyping = onQuantityChange !== undefined;
  const displayed = ownsTyping ? (draft ?? value) : value;
  // A word unit agrees with the number beside it; a record with no unit
  // leaves no mark at all.
  const printed =
    suffix ??
    (unitShownBeside
      ? undefined
      : unitLabel(t, symbol, countOf(displayed)) || undefined);

  // A value moved from outside while the text only repeated the old one (a
  // reader's code counting one more onto the focused line) is shown at once.
  const lastValue = useRef(value);
  useEffect(() => {
    const before = Number(lastValue.current);
    lastValue.current = value;
    setDraft((text) =>
      text !== null &&
      Number(value) !== before &&
      parseDraftedQuantity(text) === before
        ? null
        : text,
    );
  }, [value]);

  const valueError = useMemo(
    () => quantityStepMessage(displayed, precision, t, allowOpenRemainder),
    [displayed, precision, t, allowOpenRemainder],
  );

  // A parent may clamp what was typed — a line you can still receive two of
  // takes 2, not the 2.5 somebody tried — and the sentence about the typed
  // text must not outlive the value it described: "2" under "whole numbers
  // only" is the field contradicting itself. In committed-value mode the
  // sentence is computed from the displayed text each render and needs no
  // state; this effect belongs to the `onChange` mode only.
  useEffect(() => {
    if (ownsTyping) return;
    setTypedError((current) =>
      current && !quantityStepMessage(value, precision, t, allowOpenRemainder)
        ? ""
        : current,
    );
  }, [ownsTyping, value, precision, t, allowOpenRemainder]);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    // A field showing 0 takes the next digit after the zero: "09". A
    // number input keeps that buffer on its own, since "09" and "9" are
    // the same number to React, so the text is rewritten on the element.
    // A digit typed in front of that zero ("90", caret left of it) is the
    // same replacement, not a ten times larger number. Both modes do it:
    // a caller that stores the raw text shows the same field.
    const typed = event.target.value;
    const text =
      String(displayed) === "0" && /^[1-9]0$/.test(typed)
        ? typed[0]
        : typed.replace(/^(-?)0+(?=\d)/, "$1");
    if (text !== typed) event.target.value = text;
    if (ownsTyping) {
      setDraft(text);
      onQuantityChange?.(parseDraftedQuantity(text));
      return;
    }
    setTypedError(quantityStepMessage(text, precision, t, allowOpenRemainder));
    onChange?.(event);
  };

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    if (ownsTyping) setDraft(null);
    onBlur?.(event);
  };

  return (
    <Input
      type="number"
      step={precision.stepString}
      min={precision.min}
      value={displayed}
      onChange={handleChange}
      onBlur={handleBlur}
      error={error || typedError || valueError}
      suffix={printed}
      keepRoomForFigure
      {...props}
    />
  );
}

/** The number a unit's word agrees with, none while the field holds none. */
function countOf(value: number | string): number | undefined {
  return parseDraftedQuantity(String(value)) ?? undefined;
}

/**
 * The number a quantity text holds, or null while it holds none. The empty
 * report of a half-typed fraction and an emptied field are both null — a
 * zero the reader actually typed is a number the caller must hear about.
 */
function parseDraftedQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
