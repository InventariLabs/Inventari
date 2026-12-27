import { useTranslation } from "react-i18next";

import { DateInput, Input, FIELD_LABEL_CLASS } from "@/module-sdk";

/**
 * A day and a time as two fields: a native `datetime-local` would read in the browser's
 * zone rather than the organization's. The page turns the pair into an instant with
 * `wallTimeToIso`.
 */
export function DateTimeField({
  id,
  label,
  date,
  time,
  onDateChange,
  onTimeChange,
  error,
}: {
  id: string;
  label: string;
  date: string;
  time: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
  error?: string;
}) {
  const { t } = useTranslation("rentals");
  return (
    <div className="min-w-0 space-y-1.5">
      <span className={FIELD_LABEL_CLASS}>{label}</span>
      {/* A numeric day is longer than a time, so it takes the larger share. Both
          tracks shrink to zero: with fixed minimums the native time control
          overflows the sheet beside a sibling DateTimeField. */}
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-2">
        <DateInput
          wrapperClassName="min-w-0"
          value={date}
          onChange={onDateChange}
          displayFormat="numeric"
          aria-label={t("form.dateOf", { label })}
        />
        <Input
          wrapperClassName="min-w-0"
          id={id}
          type="time"
          value={time}
          onChange={(event) => onTimeChange(event.target.value)}
          aria-label={t("form.timeOf", { label })}
          error={error}
        />
      </div>
    </div>
  );
}
