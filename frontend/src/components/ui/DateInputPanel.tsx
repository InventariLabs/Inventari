import { forwardRef, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  format,
  isSameMonth,
  isValid,
  parseISO,
} from "date-fns";
import { Button } from "./Button";
import { calendarWeeks, DateInputGrid } from "./DateInputGrid";
import { DateInputNav } from "./DateInputNav";
import { formatLocale } from "@/utils/formatters";

/**
 * Relative jumps a field may offer. One earns a button only if its date lies
 * outside the opening month grid or is the field's usual value (UI_GUIDELINES
 * §2.8).
 */
export type DatePresetId =
  | "today"
  | "yesterday"
  | "plus1Day"
  | "plus3Days"
  | "plus1Week"
  | "plus2Weeks"
  | "plus1Month"
  | "plus3Months"
  | "plus6Months"
  | "plus1Year"
  | "plus2Years"
  | "plus3Years"
  | "minus1Week"
  | "minus1Month";

const PRESET_OFFSETS: Record<DatePresetId, (from: Date) => Date> = {
  today: (d) => d,
  yesterday: (d) => addDays(d, -1),
  plus1Day: (d) => addDays(d, 1),
  plus3Days: (d) => addDays(d, 3),
  plus1Week: (d) => addWeeks(d, 1),
  plus2Weeks: (d) => addWeeks(d, 2),
  plus1Month: (d) => addMonths(d, 1),
  plus3Months: (d) => addMonths(d, 3),
  plus6Months: (d) => addMonths(d, 6),
  plus1Year: (d) => addYears(d, 1),
  plus2Years: (d) => addYears(d, 2),
  plus3Years: (d) => addYears(d, 3),
  minus1Week: (d) => addWeeks(d, -1),
  minus1Month: (d) => addMonths(d, -1),
};

/** A day as the field holds it: `yyyy-MM-dd`. */
export const isoDay = (day: Date) => format(day, "yyyy-MM-dd");

export function parseDay(value: string): Date | null {
  if (!value) return null;
  const parsed = parseISO(value);
  return isValid(parsed) ? parsed : null;
}

/** Today in the user's own timezone. `toISOString()` would answer with UTC,
 * which is yesterday for anyone east of Greenwich after midnight. */
export function today(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export type Unavailable = { test: (iso: string) => boolean; note: string };

/** Whether the field refuses this day: outside its range, or one it names. */
function isRefused(
  iso: string,
  min?: string,
  max?: string,
  unavailable?: Unavailable,
): boolean {
  return Boolean(
    (min && iso < min) || (max && iso > max) || unavailable?.test(iso),
  );
}

/** The reason to print under a grid that shows a day the field names. */
function refusedDayNote(
  days: Date[],
  focusedDay: Date,
  unavailable?: Unavailable,
): string | null {
  if (!unavailable) return null;
  const shown = days.some(
    (day) => isSameMonth(day, focusedDay) && unavailable.test(isoDay(day)),
  );
  return shown ? unavailable.note : null;
}

interface DateInputPanelProps {
  /** The field's id, which the ids of the days start from. */
  id: string;
  value: string;
  presets?: DatePresetId[];
  min?: string;
  max?: string;
  unavailable?: Unavailable;
  /** Takes the chosen date, or "" to clear the field. */
  onChoose: (value: string) => void;
  onClose: () => void;
}

/** The calendar `DateInput` opens; the ref is the grid, where the keys work. */
export const DateInputPanel = forwardRef<HTMLDivElement, DateInputPanelProps>(
  function DateInputPanel(
    { id, value, presets = [], min, max, unavailable, onChoose, onClose },
    ref,
  ) {
    const { t } = useTranslation(["common"]);
    const selected = parseDay(value);
    const [focusedDay, setFocusedDay] = useState<Date>(selected ?? today());

    useEffect(() => {
      setFocusedDay(parseDay(value) ?? today());
    }, [value]);

    const locale = formatLocale();
    const monthLabel = useMemo(
      () =>
        new Intl.DateTimeFormat(locale, {
          month: "long",
          year: "numeric",
        }).format(focusedDay),
      [focusedDay, locale],
    );

    const weeks = useMemo(() => calendarWeeks(focusedDay), [focusedDay]);

    const outOfRange = (date: Date) =>
      isRefused(isoDay(date), min, max, unavailable);
    const refusedNote = refusedDayNote(weeks.flat(), focusedDay, unavailable);

    const commit = (date: Date) => {
      if (!outOfRange(date)) onChoose(isoDay(date));
    };

    return (
      <div
        role="presentation"
        className="p-4 space-y-4"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        {presets.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant="outline"
                size="sm"
                data-testid="date-preset"
                disabled={outOfRange(PRESET_OFFSETS[preset](today()))}
                onClick={() => commit(PRESET_OFFSETS[preset](today()))}
                className="text-xs font-medium"
              >
                {
                  // i18n-keys: today | yesterday | plus1Day | plus3Days | plus1Week | plus2Weeks | plus1Month | plus3Months | plus6Months | plus1Year | plus2Years | plus3Years | minus1Week | minus1Month
                  t(`common:datePresets.${preset}`)
                }
              </Button>
            ))}
          </div>
        )}

        <DateInputNav
          monthLabel={monthLabel}
          onStep={(months) => setFocusedDay(addMonths(focusedDay, months))}
          onStepYear={(years) => setFocusedDay(addYears(focusedDay, years))}
        />

        <DateInputGrid
          ref={ref}
          id={`${id}-day`}
          label={monthLabel}
          weeks={weeks}
          focusedDay={focusedDay}
          selected={selected}
          today={today()}
          isRefused={outOfRange}
          onMove={setFocusedDay}
          onPick={commit}
        />

        {refusedNote && (
          <p className="text-xs text-on-secondary">{refusedNote}</p>
        )}

        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChoose("")}
            className="w-full text-xs font-medium text-on-secondary"
            leftIcon={<X size={14} />}
          >
            {t("common:actions.clear")}
          </Button>
        )}
      </div>
    );
  },
);
