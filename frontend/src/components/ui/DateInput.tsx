import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Calendar } from "lucide-react";
import { cn } from "@/lib/utils";
import { DateCalendar, loadCalendar } from "./DateCalendar";
import type { DatePresetId, Unavailable } from "./DateInputPanel";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";
import { useTypedDate } from "./useTypedDate";
import {
  Sheet,
  SheetBody,
  SheetHeader,
  Z_TIER_TO_VAR,
  type SheetZTier,
} from "@/components/ui/Sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { isoDay, parseDay, today } from "@/utils/day";
import { formatDate, formatDateNumeric } from "@/utils/formatters";

/**
 * The app's date field, replacing `input[type=date]` (browser locale, forced
 * light scheme). On desktop a box to type the date in, with the calendar in a
 * popover; on phones a button that opens it in a bottom sheet (UI_GUIDELINES
 * §2.8, §4.3).
 */

/**
 * Calendar tier, as `Select` and `SearchableCombobox` (UI_GUIDELINES §4.1). At
 * the modal tier it opened behind a nested sheet holding the field, and a click
 * on a day hit the backdrop.
 */
const PANEL_LAYER = "confirm" satisfies SheetZTier;

export type { DatePresetId };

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
  presets,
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
  const touch = useMediaQuery("(pointer: coarse)");
  const [open, setOpen] = useState(false);
  // See Input.tsx: the label needs an id to point at.
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const panelId = `${triggerId}-panel`;

  const gridRef = useRef<HTMLDivElement | null>(null);
  // Whether the calendar takes the focus as it opens: a click in the box leaves
  // it there, so the reader can type the date instead.
  const focusGrid = useRef(true);

  useEffect(() => {
    // A failure is told where the calendar opens.
    loadCalendar().catch(() => {});
  }, []);
  // A calendar that arrives after its popover or sheet takes the focus itself.
  const attachGrid = useCallback((grid: HTMLDivElement | null) => {
    gridRef.current = grid;
    if (focusGrid.current) grid?.focus();
  }, []);

  // The phone sheet; the popover mounts later and hands the focus on itself.
  useEffect(() => {
    if (open && focusGrid.current) gridRef.current?.focus();
  }, [open]);

  // The same numeric day every other screen prints — the picker must not
  // spell it as "25 lis 2026" beside "30.11.2026" on the page behind it.
  const print = displayFormat === "numeric" ? formatDateNumeric : formatDate;
  const formatted = parseDay(value) ? print(value) : "";

  const typed = useTypedDate({
    value,
    shown: formatted,
    onChange,
    required,
    unreadable: t("common:datePicker.unreadable", {
      example: print(isoDay(today())),
    }),
    refusal: (iso) => {
      if (min && iso < min) {
        return t("common:datePicker.tooEarly", { date: print(min) });
      }
      if (max && iso > max) {
        return t("common:datePicker.tooLate", { date: print(max) });
      }
      return unavailable?.test(iso) ? unavailable.note : undefined;
    },
  });
  // What was typed is answered first: "required" under a wrong date misleads.
  const shownError = typed.problem ?? error;

  const panel = (
    <DateCalendar
      ref={attachGrid}
      id={triggerId}
      value={value}
      presets={presets}
      min={min}
      max={max}
      unavailable={unavailable}
      onChoose={(next) => {
        typed.drop();
        onChange(next);
        setOpen(false);
      }}
      onClose={() => setOpen(false)}
    />
  );

  const triggerProps = {
    // `combobox` carries `aria-required` and `aria-expanded`; on a plain button
    // axe rejects the former. The label names it.
    role: "combobox",
    id: triggerId,
    disabled,
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    // A combobox names the popup it opens. Ours, not Radix's id, so the
    // sheet below `sm:` carries the same one.
    "aria-controls": panelId,
    "aria-label": ariaLabel,
    "aria-required": required,
    "aria-invalid": shownError ? true : undefined,
    "aria-describedby": describedBy(
      shownError && `${triggerId}-error`,
      description && `${triggerId}-description`,
    ),
  } as const;
  const boxClass = cn(
    // The shared control height and radius (UI_GUIDELINES §2.10): this
    // trigger stands beside selects in the same dialog.
    "w-full h-control md:h-10 rounded-lg border bg-surface-card text-sm",
    "focus:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 transition-all",
    shownError ? "border-red-500" : "border-border",
    disabled && "cursor-not-allowed",
  );
  const emptyText = placeholder || t("common:datePicker.empty");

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
      <FieldNotes id={triggerId} description={description} error={shownError} />
    </div>
  );

  // Enter reads typed text; over untouched text it opens the calendar, as Arrow
  // Down always does. Either way it must not submit the form around the field.
  const handleBoxKeyDown = (e: React.KeyboardEvent) => {
    const reads = e.key === "Enter" && typed.text !== undefined;
    const opens =
      e.key === "ArrowDown" ||
      ((e.key === "Enter" || e.key === " ") && typed.text === undefined);
    if (!reads && !opens) return;
    e.preventDefault();
    if (reads) {
      typed.commit();
      return;
    }
    focusGrid.current = true;
    if (open) gridRef.current?.focus();
    else setOpen(true);
  };

  if (!isDesktop) {
    return (
      <>
        {field(
          <button
            type="button"
            {...triggerProps}
            onClick={() => {
              focusGrid.current = true;
              setOpen((o) => !o);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") handleBoxKeyDown(e);
            }}
            className={cn(
              "hit-y flex items-center px-3 text-left",
              boxClass,
              disabled && "opacity-50",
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
              {formatted || emptyText}
            </span>
          </button>,
        )}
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
      {field(
        <div className={cn("relative", disabled && "opacity-50")}>
          {/* The box, not the wrapper around it: the trigger props Radix adds
              (`aria-expanded` among them) belong on the element they describe. */}
          <PopoverPrimitive.Trigger asChild>
            <input
              ref={typed.inputRef}
              type="text"
              {...triggerProps}
              {...typed.mark}
              autoComplete="off"
              spellCheck={false}
              // A finger opens the calendar; the keyboard would cover it.
              inputMode={touch ? "none" : undefined}
              // A barcode scanned over the focused box is not a date.
              data-scanner-keep=""
              value={typed.text ?? formatted}
              placeholder={emptyText}
              onChange={(e) => {
                setOpen(false);
                typed.type(e.target.value);
              }}
              onBlur={typed.commit}
              onClick={() => {
                focusGrid.current = false;
              }}
              onKeyDown={handleBoxKeyDown}
              className={cn(
                boxClass,
                "truncate pl-[37px] pr-3 font-medium text-on placeholder:text-on-muted max-md:pl-[38px]",
                className,
              )}
            />
          </PopoverPrimitive.Trigger>
          <Calendar
            size={15}
            className="pointer-events-none absolute inset-y-0 left-[13px] my-auto text-on-muted max-md:size-4"
          />
        </div>,
      )}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={panelId}
          role="dialog"
          aria-label={t("common:datePicker.label")}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (focusGrid.current) gridRef.current?.focus();
          }}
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
