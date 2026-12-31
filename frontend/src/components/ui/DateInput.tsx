import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Calendar, X } from "lucide-react";
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  endOfMonth,
  format,
  isSameDay,
  isSameMonth,
  isValid,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { cn } from "@/lib/utils";
import { DateInputNav } from "./DateInputNav";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";
import { Button } from "@/components/ui/Button";
import {
  Sheet,
  SheetBody,
  SheetHeader,
  Z_TIER_TO_VAR,
  type SheetZTier,
} from "@/components/ui/Sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  formatDate,
  formatDateNumeric,
  formatLocale,
} from "@/utils/formatters";

/**
 * The app's date field, replacing `input[type=date]` (browser locale, forced
 * light scheme). A popover on desktop, a bottom sheet on phones (UI_GUIDELINES
 * §4.3).
 */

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

const VALUE_FORMAT = "yyyy-MM-dd";

/**
 * Calendar tier, as `Select` and `SearchableCombobox` (UI_GUIDELINES §4.1). At
 * the modal tier it opened behind a nested sheet holding the field, and a click
 * on a day hit the backdrop.
 */
const PANEL_LAYER = "confirm" satisfies SheetZTier;

interface DateInputProps {
  /** ISO date (`yyyy-MM-dd`), or "" for no date. */
  value: string;
  onChange: (value: string) => void;
  presets?: DatePresetId[];
  /** Rendered above the trigger, matching the `Input` component's label. */
  label?: string;
  placeholder?: string;
  /** A hint under the field, read with it, as `Input`'s. */
  description?: string;
  error?: string;
  disabled?: boolean;
  required?: boolean;
  /** Earliest / latest selectable date, ISO (`yyyy-MM-dd`). */
  min?: string;
  max?: string;
  /**
   * Days refused for the field's own reason (a closed month): `test` judges an
   * ISO date, `note` says why under any month with such a day.
   */
  unavailable?: Unavailable;
  className?: string;
  /** Classes for the field's box (width, spacing); `className` styles the trigger. */
  wrapperClassName?: string;
  /**
   * `"date"`: the app's usual wording; `"numeric"`: the locale's compact date,
   * for a tight field.
   */
  displayFormat?: "date" | "numeric";
  id?: string;
  "aria-label"?: string;
}

function parseValue(value: string): Date | null {
  if (!value) return null;
  const parsed = parseISO(value);
  return isValid(parsed) ? parsed : null;
}

/** Today in the user's own timezone. `toISOString()` would answer with UTC,
 * which is yesterday for anyone east of Greenwich after midnight. */
function today(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

type Unavailable = { test: (iso: string) => boolean; note: string };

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
    (day) =>
      isSameMonth(day, focusedDay) &&
      unavailable.test(format(day, VALUE_FORMAT)),
  );
  return shown ? unavailable.note : null;
}

/** The ids that describe the control: the error first, then the hint. */
function describedBy(...ids: (string | false | undefined)[]) {
  return ids.filter(Boolean).join(" ") || undefined;
}

/** What stands under the control. */
function FieldNotes({
  id,
  description,
  error,
}: {
  id: string;
  description?: string;
  error?: string;
}) {
  return (
    <>
      {description && (
        <p
          id={`${id}-description`}
          data-field-note
          className="text-xs text-on-muted"
        >
          {description}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-xs text-red-600 font-medium"
        >
          {error}
        </p>
      )}
    </>
  );
}

export function DateInput({
  value,
  onChange,
  presets = [],
  label,
  placeholder,
  description,
  error,
  disabled,
  required,
  min,
  max,
  unavailable,
  className,
  wrapperClassName,
  displayFormat = "date",
  id,
  "aria-label": ariaLabel,
}: DateInputProps) {
  const { t } = useTranslation(["common"]);
  const isDesktop = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = useState(false);
  // See Input.tsx: the label needs an id to point at.
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const panelId = `${triggerId}-panel`;

  const selected = parseValue(value);
  const [focusedDay, setFocusedDay] = useState<Date>(selected ?? today());
  const gridRef = useRef<HTMLDivElement>(null);

  // Start at the current value, with focus in the grid so arrow keys work.
  useEffect(() => {
    if (!open) return;
    setFocusedDay(parseValue(value) ?? today());
    gridRef.current?.focus();
  }, [open, value]);

  const locale = formatLocale();

  // The same numeric day every other screen prints — the picker must not
  // spell it as "25 lis 2026" beside "30.11.2026" on the page behind it.
  const formatted = selected
    ? displayFormat === "numeric"
      ? formatDateNumeric(value)
      : formatDate(value)
    : "";

  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
      }).format(focusedDay),
    [focusedDay, locale],
  );

  const weekdayLabels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
    const firstDay = startOfWeek(focusedDay, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) =>
      formatter.format(addDays(firstDay, i)),
    );
  }, [focusedDay, locale]);

  const days = useMemo(() => {
    const gridStart = startOfWeek(startOfMonth(focusedDay), {
      weekStartsOn: 1,
    });
    const cells = 42; // six weeks, so the panel never changes height
    return Array.from({ length: cells }, (_, i) => addDays(gridStart, i));
  }, [focusedDay]);

  const outOfRange = (date: Date) =>
    isRefused(format(date, VALUE_FORMAT), min, max, unavailable);
  const refusedNote = refusedDayNote(days, focusedDay, unavailable);

  const commit = (date: Date) => {
    if (outOfRange(date)) return;
    onChange(format(date, VALUE_FORMAT));
    setOpen(false);
  };

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focusedDay, -1),
      ArrowRight: () => addDays(focusedDay, 1),
      ArrowUp: () => addDays(focusedDay, -7),
      ArrowDown: () => addDays(focusedDay, 7),
      PageUp: () => addMonths(focusedDay, -1),
      PageDown: () => addMonths(focusedDay, 1),
      Home: () => startOfMonth(focusedDay),
      End: () => endOfMonth(focusedDay),
    };

    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      setFocusedDay(move());
      return;
    }

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      commit(focusedDay);
    }
  };

  const panel = (
    <div
      className="p-4 space-y-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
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
              {t(`common:datePresets.${preset}`)}
            </Button>
          ))}
        </div>
      )}

      <DateInputNav
        monthLabel={monthLabel}
        onStep={(months) => setFocusedDay(addMonths(focusedDay, months))}
        onStepYear={(years) => setFocusedDay(addYears(focusedDay, years))}
      />

      <div
        ref={gridRef}
        role="grid"
        aria-label={monthLabel}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        className="focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
      >
        <div className="grid grid-cols-7 mb-1">
          {weekdayLabels.map((weekday) => (
            <span
              key={weekday}
              className="text-[10px] font-medium uppercase text-on-secondary text-center py-1"
            >
              {weekday}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {days.map((day) => {
            const disabledDay = outOfRange(day);
            const isSelected = selected ? isSameDay(day, selected) : false;
            const isFocused = isSameDay(day, focusedDay);
            const isToday = isSameDay(day, today());
            const outside = !isSameMonth(day, focusedDay);

            return (
              <button
                key={day.toISOString()}
                type="button"
                // 44px keeps the tap target within reach on a phone.
                className={cn(
                  "h-touch w-full rounded-lg text-sm font-medium tabular-nums transition-colors",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-card",
                  outside ? "text-on-muted" : "text-on",
                  disabledDay && "opacity-40 cursor-not-allowed",
                  isToday && !isSelected && "ring-1 ring-primary-300",
                  isSelected
                    ? "bg-primary-700 text-white hover:bg-primary-800 dark:bg-primary-800 dark:hover:bg-primary-900"
                    : "hover:bg-surface-raised",
                  isFocused && !isSelected && "bg-surface-raised",
                )}
                aria-selected={isSelected}
                // Announce today, which the ring only shows.
                aria-current={isToday ? "date" : undefined}
                disabled={disabledDay}
                aria-label={new Intl.DateTimeFormat(locale, {
                  dateStyle: "long",
                }).format(day)}
                onClick={() => commit(day)}
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
      </div>

      {refusedNote && (
        <p className="text-xs text-on-secondary">{refusedNote}</p>
      )}

      {value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange("");
            setOpen(false);
          }}
          className="w-full text-xs font-medium text-on-secondary"
          leftIcon={<X size={14} />}
        >
          {t("common:actions.clear")}
        </Button>
      )}
    </div>
  );

  const triggerButton = (
    <button
      type="button"
      // `combobox` carries `aria-required` and `aria-expanded`; on a plain button
      // axe rejects the former. The label names it.
      role="combobox"
      id={triggerId}
      disabled={disabled}
      aria-haspopup="dialog"
      aria-expanded={open}
      // A combobox names the popup it opens. Ours, not Radix's id, so the
      // sheet below `sm:` carries the same one.
      aria-controls={panelId}
      aria-label={ariaLabel}
      aria-required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(
        error && `${triggerId}-error`,
        description && `${triggerId}-description`,
      )}
      onClick={() => setOpen((o) => !o)}
      className={cn(
        // The shared control height and radius (UI_GUIDELINES §2.10): this
        // trigger stands beside selects in the same dialog.
        "hit-y flex items-center w-full h-control md:h-10 px-3 rounded-lg border bg-surface-card text-sm text-left",
        "focus:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 transition-all",
        error ? "border-red-500" : "border-border",
        disabled && "opacity-50 cursor-not-allowed",
        className,
      )}
    >
      <Calendar
        size={15}
        className="text-on-muted shrink-0 mr-2.5 max-md:size-4"
      />
      <span
        className={cn(
          "flex-1 min-w-0 truncate font-medium",
          formatted ? "text-on" : "text-on-muted",
        )}
      >
        {formatted || placeholder || t("common:datePicker.empty")}
      </span>
    </button>
  );

  // Always boxed, like `Input` and `Select`, so callers size it the same way.
  const field = (control: React.ReactNode) => (
    <div className={cn("w-full space-y-1.5", wrapperClassName)}>
      {label && (
        <label htmlFor={triggerId} className={FIELD_LABEL_CLASS}>
          {label}
          {required && <RequiredStar />}
        </label>
      )}
      {control}
      <FieldNotes id={triggerId} description={description} error={error} />
    </div>
  );

  if (!isDesktop) {
    return (
      <>
        {field(triggerButton)}
        {open && (
          <Sheet
            open
            onClose={() => setOpen(false)}
            aria-label={t("common:datePicker.label")}
            id={panelId}
            zIndex={PANEL_LAYER}
          >
            {/* The header gives the phone sheet a title and a close button. */}
            <SheetHeader
              title={t("common:datePicker.label")}
              onClose={() => setOpen(false)}
            />
            <SheetBody>{panel}</SheetBody>
          </Sheet>
        )}
      </>
    );
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      {/* The button, not the field around it: the trigger props Radix adds
          (`aria-expanded` among them) belong on the element they describe. */}
      {field(
        <PopoverPrimitive.Trigger asChild>
          {triggerButton}
        </PopoverPrimitive.Trigger>,
      )}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={panelId}
          role="dialog"
          aria-label={t("common:datePicker.label")}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          // Capped at the room Radix measured, else a flipped panel runs off a
          // short window.
          className="w-[20rem] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-2xl border border-border bg-surface-card shadow-lg"
          style={{ zIndex: Z_TIER_TO_VAR[PANEL_LAYER] }}
        >
          {panel}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
