import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { isMarkedInvalid } from "./isMarkedInvalid";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";
import { writingLineClasses } from "./writingLine";

export interface NativeSelectProps extends Omit<
  React.SelectHTMLAttributes<HTMLSelectElement>,
  "size"
> {
  /** The height of `Button size="sm"`. */
  size?: "sm";
  label?: string;
  error?: string;
  /** Field hint under the control, wired to the select through
   *  `aria-describedby` — the same contract `Input.description` has. */
  description?: string;
  wrapperClassName?: string;
  labelClassName?: string;
  /** Words with a chevron and no box, for a choice that stands on a line of
   *  text over a phone's list. */
  plain?: boolean;
  /** A line to write on: the chosen words alone, over the dashed rule of
   *  `Input line`. */
  line?: boolean;
  /**
   * A frameless list-row picker (a 14px icon, chosen words, chevron) at the
   * height of a row's small button (UI_GUIDELINES §2.10), content-sized;
   * without `field-sizing` support it is as wide as the longest option.
   */
  rowIcon?: React.ReactNode;
}

function sizeClasses(size: NativeSelectProps["size"]) {
  return size === "sm" ? "h-control-sm md:h-8 py-0" : undefined;
}

/** Nearer the edge where the select has no box, and smaller in a list's row. */
function Chevron({ tight, small }: { tight: boolean; small: boolean }) {
  return (
    <ChevronDown
      size={18}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute top-1/2 -translate-y-1/2 shrink-0 text-on-muted max-md:size-4",
        tight ? "right-2" : "right-3",
        small && "size-4",
      )}
    />
  );
}

const NativeSelect = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  (
    {
      className,
      label,
      error,
      description,
      children,
      wrapperClassName,
      labelClassName,
      plain = false,
      line,
      rowIcon,
      size,
      id,
      required,
      "aria-required": ariaRequired,
      "aria-describedby": describedBy,
      "aria-invalid": ariaInvalid,
      ...props
    },
    ref,
  ) => {
    // See Input.tsx — required natively or via `aria-required` (inline-
    // validating forms); both get the star, only native blocks submit.
    const requiredMark =
      required || ariaRequired === true || ariaRequired === "true";
    // See Input.tsx — the label needs an id to point at, and callers rarely
    // supply one.
    const generatedId = React.useId();
    const selectId = id ?? generatedId;
    // See Input.tsx — a hint a screen reader cannot reach is decoration,
    // not documentation: the select points at it through aria-describedby.
    const descriptionId = `${selectId}-description`;
    // As Input: the message has an id the invalid select points at.
    const errorId = `${selectId}-error`;
    const invalid = isMarkedInvalid(error, ariaInvalid);
    const describedByIds =
      [error ? errorId : null, description ? descriptionId : null, describedBy]
        .filter(Boolean)
        .join(" ") || undefined;

    // Our chevron for one look across selects; the control stays native, so a
    // phone opens the system picker (UI_GUIDELINES §2.10).
    const select = (
      <div className="relative">
        <select
          id={selectId}
          required={required}
          aria-required={requiredMark || undefined}
          aria-invalid={error ? true : ariaInvalid}
          aria-describedby={describedByIds}
          className={cn(
            // The shared control height (UI_GUIDELINES §2.2).
            "w-full h-control md:h-10 pl-3 pr-10 rounded-lg",
            // A chosen option longer than the field ends in an ellipsis, not
            // in half a letter; the open list shows it whole.
            "appearance-none truncate",
            "border border-border bg-surface-card",
            "text-sm text-on",
            "focus:outline-none focus:ring-2 focus:ring-ring/20 focus:border-ring",
            "transition-all duration-200",
            "disabled:opacity-50 disabled:cursor-not-allowed",
            "dark:[color-scheme:dark]",
            plain &&
              "w-auto max-w-full border-0 bg-transparent pl-2 pr-8 text-right text-xs text-on-secondary focus:ring-ring [text-align-last:right]",
            sizeClasses(size),
            writingLineClasses(
              line,
              "w-auto max-w-full py-0 md:h-8 [field-sizing:content]",
            ),
            rowIcon &&
              "h-control-sm md:h-8 w-auto max-w-full border-0 bg-transparent pl-7 pr-7 text-xs hover:bg-surface-raised focus:ring-ring [field-sizing:content] [&>option]:text-on",
            invalid &&
              "border-red-500 focus:ring-red-500/20 focus:border-red-500",
            className,
          )}
          ref={ref}
          {...props}
        >
          {children}
        </select>
        {rowIcon && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2"
          >
            {rowIcon}
          </span>
        )}
        {!line && (
          <Chevron tight={plain || Boolean(rowIcon)} small={Boolean(rowIcon)} />
        )}
      </div>
    );

    // Always boxed, so `wrapperClassName` applies without a label too.
    return (
      <div
        className={cn(
          "w-full space-y-1.5",
          rowIcon && "w-fit max-w-full",
          wrapperClassName,
        )}
      >
        {label && (
          <label
            htmlFor={selectId}
            className={cn(
              // `block`, as Input, keeps the field level with its neighbours.
              FIELD_LABEL_CLASS,
              labelClassName,
            )}
          >
            {label}
            {requiredMark && <RequiredStar />}
          </label>
        )}
        {select}
        {description && (
          <p
            id={descriptionId}
            data-field-note
            className="text-xs text-on-muted"
          >
            {description}
          </p>
        )}
        {error && (
          <p
            id={errorId}
            role="alert"
            className="text-xs text-red-600 font-medium"
          >
            {error}
          </p>
        )}
      </div>
    );
  },
);

NativeSelect.displayName = "NativeSelect";

export { NativeSelect };
