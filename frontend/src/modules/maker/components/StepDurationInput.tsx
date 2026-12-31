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
  /** What the time is (work, waiting). */
  label: string;
  /** The name for a screen reader, with the step it belongs to. */
  ariaLabel?: string;
  /** The time as stored, in minutes; "" for none. */
  minutes: string;
  onChange: (minutes: string) => void;
  testId: string;
  /** The label before a line to write on, in a row of words. */
  line?: boolean;
}

/**
 * A step's time typed in minutes, hours or days and kept in minutes. The unit
 * opens on the one the stored time fills.
 *
 * The field shows what was typed, key by key ("1.0" on the way to "1.05"); a
 * unit chosen after the number reads the same number in the new unit. A time
 * set from outside (the add row cleared once its step is added) replaces what
 * it shows.
 */
export function StepDurationInput({
  label,
  ariaLabel,
  minutes,
  onChange,
  testId,
  line,
}: StepDurationInputProps) {
  const { t } = useTranslation("maker");
  const [unit, setUnit] = useState<DurationUnit>(() => unitOf(minutes));
  const [typed, setTyped] = useState(() => inUnit(minutes, unit));
  const [shown, setShown] = useState(minutes);
  if (minutes !== shown) {
    setShown(minutes);
    if (!sameTime(toMinutes(typed, unit), minutes)) {
      setTyped(inUnit(minutes, unit));
    }
  }
  const names: Record<DurationUnit, string> = {
    minutes: t("steps.units.minutes"),
    hours: t("steps.units.hours"),
    days: t("steps.units.days"),
  };
  return (
    <div
      className={line ? "flex items-center gap-1" : "flex items-end gap-1.5"}
    >
      {line && <span className="text-sm text-on-muted">{label}</span>}
      <Input
        wrapperClassName={line ? "w-8 shrink-0" : "w-20"}
        type="number"
        min="0"
        step="any"
        line={line}
        label={line ? undefined : label}
        aria-label={ariaLabel ?? label}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange(toMinutes(e.target.value, unit));
        }}
        data-testid={testId}
      />
      <NativeSelect
        line={line}
        wrapperClassName={line ? "w-auto shrink-0" : "w-24 shrink-0"}
        aria-label={t("steps.unitOf", { label })}
        value={unit}
        onChange={(e) => {
          const chosen = e.target.value as DurationUnit;
          setUnit(chosen);
          onChange(toMinutes(typed, chosen));
        }}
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

/** Two stored times that are the same number of minutes ("60" and "60.00"). */
function sameTime(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.trim() === "" || b.trim() === "") return false;
  return Number(a) === Number(b);
}
