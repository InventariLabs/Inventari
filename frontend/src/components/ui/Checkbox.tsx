import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CheckboxProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  label?: React.ReactNode;
  indeterminate?: boolean;
  /**
   * A bare checkbox is 16×16; on a phone that is below the 44px floor. This
   * wraps it in a label that is 44×44 below `md:` — the whole square toggles
   * it — and drops back to the box itself above, so the desktop layout and
   * its row heights do not move. Under a finger the square stays there too,
   * laid over the padding around the box; a table row shorter than the square
   * grows to hold it (`index.css`).
   * Ignored when `label` already wraps it.
   */
  touchTarget?: boolean;
  /**
   * `round` marks a piece of work as done, so that it does not read as the
   * square box that selects a row for an action on several.
   */
  shape?: "square" | "round";
}

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  (
    {
      className,
      label,
      indeterminate,
      touchTarget,
      shape = "square",
      id,
      ...props
    },
    ref,
  ) => {
    const localRef = React.useRef<HTMLInputElement>(null);
    const generatedId = React.useId();
    // The touch-target label points at its box by id, so the pair is wired
    // even where the caller gave none.
    const inputId = id ?? (touchTarget ? generatedId : undefined);

    React.useImperativeHandle(ref, () => localRef.current!);

    React.useEffect(() => {
      if (localRef.current) {
        localRef.current.indeterminate = !!indeterminate;
      }
    }, [indeterminate]);

    const input = (
      <input
        type="checkbox"
        id={inputId}
        ref={localRef}
        className={cn(
          // Native checkboxes take their tick and fill from `accent-color`,
          // not `text-*`; the app's green keeps them off the browser's blue.
          "h-4 w-4 shrink-0 rounded border-border accent-emerald-600 focus:ring-primary-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all",
          shape === "round" &&
            "peer h-[18px] w-[18px] appearance-none rounded-full border border-current text-on-muted checked:border-transparent checked:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:checked:bg-primary-800",
          className,
        )}
        {...props}
      />
    );

    const checkbox =
      shape === "round" ? (
        <span className="relative inline-flex shrink-0">
          {input}
          <Check
            size={12}
            strokeWidth={3}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto hidden text-white peer-checked:block"
          />
        </span>
      ) : (
        input
      );

    if (label) {
      return (
        <label
          htmlFor={id}
          className={cn(
            "flex min-h-touch min-w-touch items-center gap-2 cursor-pointer select-none md:min-h-0 md:min-w-0",
            props.disabled && "cursor-not-allowed opacity-50",
          )}
        >
          {checkbox}
          {typeof label === "string" ? (
            <span className="text-sm text-on-secondary">{label}</span>
          ) : (
            label
          )}
        </label>
      );
    }

    if (touchTarget) {
      return (
        <label
          htmlFor={inputId}
          className={cn(
            "inline-flex min-h-touch min-w-touch cursor-pointer items-center justify-center md:min-h-0 md:min-w-0 md:touch:relative md:touch:-m-3.5",
            props.disabled && "cursor-not-allowed",
          )}
        >
          {checkbox}
        </label>
      );
    }

    return checkbox;
  },
);

Checkbox.displayName = "Checkbox";

export { Checkbox };
