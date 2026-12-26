import * as React from "react";
import { cn } from "@/lib/utils";
import { isMarkedInvalid } from "./isMarkedInvalid";
import { RequiredStar } from "./fieldLabel";
import { LengthLimitNote } from "./LengthLimitNote";
import { useLengthLimit } from "./useLengthLimit";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: React.ReactNode;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  description?: string;
  suffix?: string;
  wrapperClassName?: string;
  labelClassName?: string;
  /**
   * Requiredness. `required` keeps its native meaning — the browser
   * blocks submit and the star joins the label. Forms that validate inline
   * pass `aria-required` instead: same star and announcement, no browser
   * bubble hijacking their error flow. Never bake ` *` into the label string.
   */
  required?: boolean;
}

/**
 * The keyboard a phone brings up. An iPhone's keypad with digits and a
 * separator has no minus, so a number that may go below zero keeps the full one.
 */
const keyboardFor = (
  type: string | undefined,
  min: InputProps["min"],
): Pick<InputProps, "inputMode" | "enterKeyHint"> => {
  if (type === "number" && Number(min) >= 0) return { inputMode: "decimal" };
  return type === "search" ? { enterKeyHint: "search" } : {};
};

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      type,
      label,
      error: givenError,
      leftIcon,
      rightIcon,
      description,
      suffix,
      wrapperClassName,
      labelClassName,
      id,
      required,
      "aria-required": ariaRequired,
      "aria-describedby": describedBy,
      "aria-invalid": ariaInvalid,
      style,
      ...props
    },
    ref,
  ) => {
    // Required either natively or semantically (forms with their own inline
    // validation): both get the star and the announcement, only the former
    // the browser's submit blocking.
    const requiredMark =
      required || ariaRequired === true || ariaRequired === "true";
    // Callers rarely pass an id, and without one `htmlFor` pointed at nothing:
    // the label was on screen but missing from the accessibility tree.
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const limit = useLengthLimit(props.value, props.maxLength);
    const error = givenError ?? limit.over;
    const invalid = isMarkedInvalid(error, ariaInvalid);
    // An error a screen reader cannot reach is not reported.
    // The message carries an id, the field points at it, and `role="alert"`
    // announces it when it appears — one mechanism for every form field.
    const errorId = `${inputId}-error`;
    const limitId = `${inputId}-limit`;
    const descriptionId = `${inputId}-description`;
    const describedByIds =
      [
        error ? errorId : null,
        limit.reached ? limitId : null,
        description ? descriptionId : null,
        describedBy,
      ]
        .filter(Boolean)
        .join(" ") || undefined;
    // The suffix is drawn inside the field, 12px from its right edge. Its
    // rendered width decides how much right padding the field needs; a
    // character count over-reserves on a long unit like "zł / kg" and cuts
    // the typed figure off in a narrow column.
    const suffixRef = React.useRef<HTMLDivElement>(null);
    const [suffixWidth, setSuffixWidth] = React.useState(0);
    React.useLayoutEffect(() => {
      const node = suffixRef.current;
      if (!node) return;
      // A hidden field measures zero; the observer reports its width once
      // the suffix is laid out.
      const measure = () => setSuffixWidth(node.getBoundingClientRect().width);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }, [suffix]);

    return (
      <div className={cn("w-full space-y-1.5", wrapperClassName)}>
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              // `block`, not the inline default: an inline label sits in a line
              // box sized by the wrapper's inherited line-height, which pushed
              // the field ~8px lower than the `block`-labelled controls beside
              // it (DateInput, Select) in the same grid row.
              "block text-xs font-medium uppercase text-on-secondary tracking-wide",
              labelClassName,
            )}
          >
            {label}
            {requiredMark && <RequiredStar />}
          </label>
        )}
        <div className="relative">
          {leftIcon && (
            <div className="absolute left-3 top-1/2 -translate-y-1/2 text-on-muted">
              {leftIcon}
            </div>
          )}
          <input
            id={inputId}
            type={type}
            {...keyboardFor(type, props.min)}
            required={required}
            aria-required={requiredMark || undefined}
            aria-invalid={error ? true : ariaInvalid}
            aria-describedby={describedByIds}
            className={cn(
              // 44px touch target below `md:`, desktop density above it.
              "flex h-control md:h-10 w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-on placeholder:text-on-muted",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/20 focus-visible:border-primary-500",
              "transition-all duration-200",
              "disabled:opacity-50 disabled:cursor-not-allowed",
              type === "number" &&
                "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
              leftIcon && "pl-10",
              rightIcon && "pr-10",
              invalid &&
                "border-red-500 focus-visible:ring-red-500/20 focus-visible:border-red-500",
              className,
              // Last, so a caller's own `px-*` cannot take back the room the
              // suffix is drawn over before its width is measured: the unit
              // sits 12px from the right edge.
              suffix && "pr-12",
            )}
            style={
              suffix && suffixWidth
                ? {
                    ...style,
                    // The suffix's own width, the 12px it sits from the right
                    // edge, and an 8px gap before the figure.
                    paddingRight: `calc(${suffixWidth}px + 1.25rem)`,
                  }
                : style
            }
            ref={ref}
            {...props}
          />
          {rightIcon && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-on-muted">
              {rightIcon}
            </div>
          )}
          {suffix && (
            <div
              ref={suffixRef}
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-on-muted"
            >
              {suffix}
            </div>
          )}
        </div>
        {description && (
          <p
            id={descriptionId}
            data-field-note
            className="text-xs text-on-muted"
          >
            {description}
          </p>
        )}
        <LengthLimitNote id={limitId} text={limit.reached} />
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

Input.displayName = "Input";

export { Input };
