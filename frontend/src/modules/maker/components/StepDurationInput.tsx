import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/module-sdk";
import {
  DURATION_UNITS,
  inUnit,
  toMinutes,
  unitOf,
  type DurationUnit,
} from "@/modules/maker/lib/duration";

interface StepDurationInputProps {
  /** The visible label: what the time is (work, waiting). */
  label: string;
  /** The field's name for a screen reader, with the step it belongs to. */
  ariaLabel?: string;
  /** The time as stored, in minutes; "" for none. */
  minutes: string;
  onChange: (minutes: string) => void;
  testId: string;
}

/**
 * A step's time typed in minutes, hours or days and kept in minutes: ten
 * days of curing is typed as 10 days, not worked out as 14400 minutes. The
 * unit opens on the one the stored time fills.
 */
export function StepDurationInput({
  label,
  ariaLabel,
  minutes,
  onChange,
  testId,
}: StepDurationInputProps) {
  const { t } = useTranslation("maker");
  const [unit, setUnit] = useState<DurationUnit>(() => unitOf(minutes));
  const names: Record<DurationUnit, string> = {
    minutes: t("steps.units.minutes"),
    hours: t("steps.units.hours"),
    days: t("steps.units.days"),
  };
  return (
    <div className="flex items-end gap-1.5">
      <Input
        wrapperClassName="w-20"
        type="number"
        min="0"
        step="any"
        label={label}
        aria-label={ariaLabel}
        value={inUnit(minutes, unit)}
        onChange={(e) => onChange(toMinutes(e.target.value, unit))}
        className="h-8 text-sm"
        data-testid={testId}
      />
      <NativeSelect
        wrapperClassName="w-24 shrink-0"
        aria-label={t("steps.unitOf", { label })}
        value={unit}
        onChange={(e) => setUnit(e.target.value as DurationUnit)}
        data-testid={`${testId}-unit`}
      >
        {DURATION_UNITS.map((each) => (
          <option key={each.id} value={each.id}>
            {names[each.id]}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
