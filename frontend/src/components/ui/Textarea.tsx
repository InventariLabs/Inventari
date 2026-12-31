import * as React from "react";
import { cn } from "@/lib/utils";
import { isMarkedInvalid } from "./isMarkedInvalid";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";
import { LengthLimitNote } from "./LengthLimitNote";
import { useLengthLimit } from "./useLengthLimit";
import { writingLineClasses } from "./writingLine";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  wrapperClassName?: string;
  labelClassName?: string;
  /** A line to write on in place of the boxed field. */
  line?: boolean;
  /** A boxed field one line tall until its text asks for more. */
  oneLine?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      label,
      error: givenError,
      wrapperClassName,
      labelClassName,
      line,
      oneLine,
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
    // supply one. The same file carries the error-reporting contract.
    const generatedId = React.useId();
    const textareaId = id ?? generatedId;
    const limit = useLengthLimit(props.value, props.maxLength);
    const error = givenError ?? limit.over;
    const invalid = isMarkedInvalid(error, ariaInvalid);
    const errorId = `${textareaId}-error`;
    const limitId = `${textareaId}-limit`;
    const describedByIds =
      [error ? errorId : null, limit.reached ? limitId : null, describedBy]
        .filter(Boolean)
        .join(" ") || undefined;

    return (
      <div className={cn("w-full space-y-1.5", wrapperClassName)}>
        {label && (
          <label
            htmlFor={textareaId}
            className={cn(
              // See Input.tsx — `block` keeps the label out of an inherited
              // line box, so the field starts at the same height as its
              // neighbours.
              FIELD_LABEL_CLASS,
              labelClassName,
            )}
          >
            {label}
            {requiredMark && <RequiredStar />}
          </label>
        )}
        <textarea
          id={textareaId}
          required={required}
          aria-required={requiredMark || undefined}
          aria-invalid={error ? true : ariaInvalid}
          aria-describedby={describedByIds}
          className={cn(
            "flex w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-on placeholder:text-on-muted",
            "focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500",
            "transition-all duration-200",
            "disabled:opacity-50 disabled:cursor-not-allowed",
            oneLine
              ? "min-h-control resize-none md:min-h-10"
              : "min-h-24 resize-y",
            // One line tall until the text asks for more.
            writingLineClasses(
              line,
              "min-h-control resize-none py-1 md:min-h-8",
            ),
            invalid &&
              "border-red-500 focus:ring-red-500/20 focus:border-red-500",
            className,
          )}
          ref={ref}
          {...props}
        />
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

Textarea.displayName = "Textarea";

export { Textarea };
