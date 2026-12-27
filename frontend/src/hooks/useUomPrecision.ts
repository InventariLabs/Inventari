import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { formatQuantityLocale } from "@/utils/formatters";

export interface UomPrecision {
  /** HTML input step string, e.g. "1", "0.01", "0.001" */
  stepString: string;
  /** Numeric step value */
  step: number;
  /**
   * The floor of a sealed record; a caller allowing an opened package's remainder
   * goes below it (`quantityStepMessage`).
   */
  min: number;
  /** True when the UoM requires integer quantities (rounding >= 1) */
  isInteger: boolean;
  /** Number of significant decimal places allowed */
  decimalPlaces: number;
}

/**
 * Scale of the quantity columns (`numeric(12,3)`); a unit's step is floored at
 * it, as `quantity_step()` does on the server. Only the server's refusal in
 * `validate_quantity_precision_async` counts places from the raw `rounding`,
 * which differs only for a unit finer than 0.001 (none can be created today).
 *
 * Mirrors the backend's `QUANTITY_SCALE`; `npm run check:quantity-bounds`
 * compares it, and `QUANTITY_MAX` in `modules/shopping_lists/quantityBounds.ts`,
 * with `app/schemas/validators.py`.
 */
export const QUANTITY_STEP = 0.001;

const FALLBACK: UomPrecision = {
  stepString: "any",
  step: QUANTITY_STEP,
  min: QUANTITY_STEP,
  isInteger: false,
  decimalPlaces: 3,
};

/**
 * Decimal places the step keeps (2 for a centimetre). The API sends `rounding` as
 * `numeric(12,6)` text ('0.010000'), so counting its decimals would give 6; this
 * matches the backend's `_kept_decimal_places`.
 */
function keptDecimalPlaces(step: number): number {
  const normalized = String(step);
  if (normalized.includes("e") || normalized.includes("E")) {
    const [, exp] = normalized.toLowerCase().split("e");
    return Math.abs(Number(exp));
  }
  const dot = normalized.indexOf(".");
  return dot === -1 ? 0 : normalized.length - dot - 1;
}

/** The constraints a unit names, or the permissive fallback when none does. */
function precisionOf(rounding: unknown): UomPrecision {
  // `rounding` arrives as text; floored at the column scale (see QUANTITY_STEP).
  const stepValue = Math.max(Number(rounding), QUANTITY_STEP);
  if (!Number.isFinite(stepValue)) return FALLBACK;

  if (stepValue >= 1) {
    return {
      stepString: "1",
      step: 1,
      min: 1,
      isInteger: true,
      decimalPlaces: 0,
    };
  }

  // e.g. 0.010000 → step 0.01, "0.01", 2 decimal places
  // e.g. 0.001000 → step 0.001, "0.001", 3 decimal places
  return {
    stepString: String(stepValue),
    step: stepValue,
    min: stepValue,
    isInteger: false,
    decimalPlaces: keptDecimalPlaces(stepValue),
  };
}

/**
 * Input constraints for a UoM id, from the cached unit list; permissive while
 * absent or unloaded.
 */
export function useUomPrecision(
  uomId: string | null | undefined,
): UomPrecision {
  const { data: uoms } = useFlatUoms();

  return useMemo<UomPrecision>(() => {
    if (!uomId || !uoms) return FALLBACK;
    const uom = uoms.find((u) => u.id === uomId);
    return uom ? precisionOf(uom.rounding) : FALLBACK;
  }, [uomId, uoms]);
}

/**
 * The same by symbol, for WMS lines that carry no id. The first unit with the
 * symbol wins; units of one organization sharing a symbol share a step.
 */
export function useUomPrecisionBySymbol(
  symbol: string | null | undefined,
): UomPrecision {
  const { data: uoms } = useFlatUoms();

  return useMemo<UomPrecision>(() => {
    if (!symbol || !uoms) return FALLBACK;
    const uom = uoms.find((u) => u.symbol === symbol);
    return uom ? precisionOf(uom.rounding) : FALLBACK;
  }, [symbol, uoms]);
}

/** The unit's symbol, from the id or the symbol given. */
export function useUomSymbol(
  uomId: string | null | undefined,
  uomSymbol: string | null | undefined,
): string | null | undefined {
  const { data: uoms } = useFlatUoms();
  if (!uomId) return uomSymbol;
  return uoms?.find((u) => u.id === uomId)?.symbol;
}

/**
 * Why the value does not fit the unit, or "" when it does. `allowOpenRemainder`
 * accepts the fraction below one left in an opened package (0.8 pcs); a whole
 * piece plus a fraction (1.5) is refused either way. Mirrors the server's
 * `allow_open_remainder`.
 */
export function quantityStepMessage(
  raw: number | string,
  precision: UomPrecision,
  t: (key: string, options?: Record<string, unknown>) => string,
  allowOpenRemainder = false,
): string {
  const value = typeof raw === "number" ? raw : parseFloat(raw);
  if (!Number.isFinite(value)) return "";

  const openedRemainder =
    allowOpenRemainder && precision.isInteger && value > 0 && value < 1;

  if (value < precision.min && !openedRemainder) {
    return t("units.validation.belowMin", {
      min: formatQuantityLocale(precision.min),
    });
  }
  if (precision.isInteger) {
    return openedRemainder || value === Math.trunc(value)
      ? ""
      : t("units.validation.integerRequired");
  }
  if (precision.decimalPlaces <= 0) return "";

  const factor = Math.pow(10, precision.decimalPlaces);
  const rounded = Math.round(value * factor) / factor;
  if (Math.abs(value - rounded) > 1e-9) {
    return t("units.validation.tooManyDecimals", {
      places: precision.decimalPlaces,
    });
  }
  if (
    Math.abs(value / precision.step - Math.round(value / precision.step)) > 1e-9
  ) {
    return t("units.validation.notOnStep", { step: precision.step });
  }
  return "";
}

/**
 * `quantityStepMessage` as a plain function over the cached units, so a form with
 * many lines can check them all and disable saving. "" also while a field is
 * empty or half-typed.
 */
export function useQuantityStepCheck(): (
  value: number | string,
  unit: { uomId?: string | null; uomSymbol?: string | null },
) => string {
  const { data: uoms } = useFlatUoms();
  const { t } = useTranslation("common");

  return useCallback(
    (value, unit) => {
      const uom = uoms?.find((u) =>
        unit.uomId ? u.id === unit.uomId : u.symbol === unit.uomSymbol,
      );
      if (!uom) return "";
      return quantityStepMessage(value, precisionOf(uom.rounding), t);
    },
    [uoms, t],
  );
}
