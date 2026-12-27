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
  /** Unit id for step and precision; permissive (step="any") when absent. */
  uomId?: string | null;
  /**
   * Unit symbol, for callers with no id (WMS lines carry only `uom_symbol`).
   * Ignored when `uomId` is given.
   */
  uomSymbol?: string | null;
  /**
   * This field's own floor, when lower than the unit's: zero clears an unreceived
   * line, and a correction delta may be negative. Defaults to the unit's minimum;
   * step and decimals stay the unit's.
   */
  min?: number;
  /**
   * The record may be an opened package, so a fraction below one is allowed (a
   * whole piece plus a fraction is not), mirroring the server's
   * `allow_open_remainder`. Default false.
   */
  allowOpenRemainder?: boolean;
  /** The unit is already named beside the field. */
  unitShownBeside?: boolean;
  value: number | string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /**
   * Alternative to `onChange` for numeric state: the number held, or `null` while
   * the text holds none (a half-typed "12." reports as "", and `Number("") === 0`
   * would rewrite the field). While given, the field keeps the typed text and
   * shows `value` again on blur, or sooner if `value` moves while the text only
   * repeats it; `onChange` is not called. Mutually exclusive with it.
   */
  onQuantityChange?: (quantity: number | null) => void;
}

/**
 * Number input enforcing the unit's precision: unit inside the field (unless
 * `unitShownBeside`), `step` and `min` from `uom.rounding`, `step="any"` without
 * a loaded unit, and an error for fractions in a whole-number unit (except with
 * `allowOpenRemainder`). A given value is checked too, not only typed ones.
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
  // Typed text in committed-value mode, from first change to blur. Echoing the
  // browser's value verbatim keeps React from eating a half-typed dot; `null`
  // means show `value`.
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

  // A parent may clamp the typed value (2.5 to 2), and the old error must not
  // survive. Only `onChange` mode: committed-value mode derives the error each
  // render.
  useEffect(() => {
    if (ownsTyping) return;
    setTypedError((current) =>
      current && !quantityStepMessage(value, precision, t, allowOpenRemainder)
        ? ""
        : current,
    );
  }, [ownsTyping, value, precision, t, allowOpenRemainder]);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    // Typing next to a shown 0 gives "09" or "90"; "09" equals 9 to React, so the
    // text is rewritten to the typed digit in both modes.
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

/** Null for a half-typed or emptied field; a typed zero is a number. */
function parseDraftedQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
