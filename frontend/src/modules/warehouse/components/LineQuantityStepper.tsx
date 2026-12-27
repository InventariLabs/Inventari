import { Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { QuantityInput } from "@/components/ui/QuantityInput";
import { useUomPrecision } from "@/hooks/useUomPrecision";

interface Props {
  value: number;
  /**
   * The number the field holds, or null while it holds none: a cleared field
   * and an incomplete fraction both report null. Each window decides what that
   * means: correction and return read it as zero, one that requires the number
   * waits.
   */
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  /** The line's unit; it decides the step. */
  uomId?: string | null;
  /** Names the field, and the two buttons through it. */
  label: string;
  /** Names the step buttons themselves, where several steppers stand on one screen. */
  decreaseLabel?: string;
  increaseLabel?: string;
  /** A list may hold the remainder of an opened package, below one piece. */
  allowOpenRemainder?: boolean;
  /** The unit's name inside the field, where nothing beside it says one. */
  unit?: string;
  /** Tone of the number, decided by the caller. */
  className?: string;
  /** A sentence for a number the field holds but the window will not accept. */
  error?: string;
}

/**
 * How many units of a document line a window is talking about. One control for
 * the correction and return windows, so typing and the buttons obey the same
 * bounds.
 *
 * The step is the unit's own, not 1: a fixed step would save half a piece, and
 * jump by a whole kilogram on a line counted in kilograms.
 *
 * The buttons keep their shared control size: the flex row would otherwise
 * squeeze them beside the stretching field.
 */
export function LineQuantityStepper({
  value,
  onChange,
  min,
  max,
  uomId,
  label,
  decreaseLabel,
  increaseLabel,
  allowOpenRemainder = false,
  unit,
  className,
  error,
}: Props) {
  const { t } = useTranslation(["common"]);
  const precision = useUomPrecision(uomId);
  // The step the field accepts, so a click never lands on a value the unit
  // refuses. With no unit named or read yet the step is the permissive "any",
  // which cannot be added, so a click moves by one.
  const buttonStep = precision.stepString === "any" ? 1 : precision.step;
  // A list of opened records has no line of zero: with no floor given, the
  // buttons stop at their own step (the unit's smallest sealed quantity, or one
  // piece while the unit is unknown) instead of walking down to 0 or to a
  // fraction.
  const floor = min ?? (allowOpenRemainder ? buttonStep : undefined);
  const clamp = (next: number) =>
    Math.min(max ?? Infinity, Math.max(floor ?? -Infinity, next));
  const byStep = (direction: 1 | -1) => {
    const next = value + direction * buttonStep;
    const onStep = Math.round(next / buttonStep) * buttonStep;
    return clamp(Number(onStep.toFixed(precision.decimalPlaces)));
  };

  return (
    // Top-aligned, with the error reaching under both buttons (a button and a
    // gap each side): it neither moves the buttons off the field's line nor
    // pushes them apart, and has the whole width to read in.
    <div className="flex items-start gap-1">
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0"
        onClick={() => onChange(byStep(-1))}
        disabled={floor !== undefined && value <= floor}
        aria-label={decreaseLabel ?? t("common:actions.decrease")}
      >
        <Minus size={16} />
      </Button>
      <QuantityInput
        uomId={uomId}
        min={min}
        max={max}
        value={value}
        onQuantityChange={onChange}
        aria-label={label}
        suffix={unit}
        error={error}
        allowOpenRemainder={allowOpenRemainder}
        className={`text-center ${className ?? ""}`}
        // The unit is drawn at the field's right edge, so a field with one
        // fills the space between the buttons. Without one the field and its
        // wrapper are narrow, so "+" stays beside it.
        wrapperClassName={`${unit ? "" : "w-24"} [&>[role=alert]]:-mx-12 md:[&>[role=alert]]:-mx-11`}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0"
        onClick={() => onChange(byStep(1))}
        disabled={max !== undefined && value >= max}
        aria-label={increaseLabel ?? t("common:actions.increase")}
      >
        <Plus size={16} />
      </Button>
    </div>
  );
}
