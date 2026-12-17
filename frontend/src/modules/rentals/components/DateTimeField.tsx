import { useTranslation } from "react-i18next";

import { DateInput, Input, FIELD_LABEL_CLASS } from "@/module-sdk";

/**
 * A day and a time as two fields.
 *
 * The shared date field carries the day; the time is a native `time` input,
 * because the app has no date-time control and a native `datetime-local` would
 * read in the browser's zone rather than the organization's. The page that
 * uses this turns the pair into an instant with `wallTimeToIso`.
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
      {/* The date takes the larger share: a numeric day is longer than the
          four digits and colon of a time. Both tracks can shrink to zero:
          fixed floors summed to more than the column beside a sibling
          DateTimeField, and the native time control then poked 3px past the
          sheet's edge instead of staying on the date's right edge. */}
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
