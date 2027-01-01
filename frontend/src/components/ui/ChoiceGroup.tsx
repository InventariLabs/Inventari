import * as React from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";
import { HelpField } from "./HelpField";

export interface ChoiceOption {
  id: string;
  label: string;
  /** What choosing this option means, shown inside it. */
  description?: string;
  /** Classes for the chosen state, when this option tints differently. */
  selectedClassName?: string;
}

export interface ChoiceGroupProps {
  /** Names the whole group, the way a field label names one control. */
  label: string;
  /** Sits under the label, before the options — a sentence, not a tooltip. */
  hint?: string;
  /** A sentence behind a "?" beside the label, for a question few meet. */
  help?: string;
  options: ChoiceOption[];
  value: string;
  onChange: (id: string) => void;
  /**
   * Draws the star and announces the group as required; `aria-required` is
   * defined on `radiogroup`, not `group`.
   */
  required?: boolean;
  /**
   * What is missing, after a save attempt without an answer; else save greys out
   * with nothing saying why.
   */
  error?: string;
  /**
   * What the chosen option leads to: a line under the options. On a low screen
   * (a phone held sideways) it stands on the label's line, so nothing above
   * the options can push it under the bar at the bottom. With `help` it stays
   * under the options there too.
   */
  outcome?: string;
  /**
   * `wrap`: chips on a line; `grid`: a column per option (stacked on a phone with
   * descriptions); `grid2`: two long explanations; `pair`: two short answers side
   * by side on a phone too.
   */
  layout?: "wrap" | "grid" | "grid2" | "pair";
  className?: string;
}

const SELECTED_DEFAULT =
  "border-primary-500 bg-primary-50 dark:bg-primary-900/30 text-on-primary";
const UNSELECTED = "border-border text-on-secondary hover:border-primary-400";

/** On a low screen: the label and the outcome share a line, the rest follows. */
const OUTCOME_ROW =
  "sm:[@media(max-height:500px)]:flex sm:[@media(max-height:500px)]:flex-wrap sm:[@media(max-height:500px)]:items-baseline sm:[@media(max-height:500px)]:justify-between sm:[@media(max-height:500px)]:gap-x-4 sm:[@media(max-height:500px)]:gap-y-1.5 sm:[@media(max-height:500px)]:space-y-0";
const UNDER_OUTCOME =
  "sm:[@media(max-height:500px)]:order-1 sm:[@media(max-height:500px)]:w-full";

/**
 * Chips with exactly one chosen: a `radiogroup` (not toggle buttons), so
 * requiredness is announced, arrows move the choice and there is one tab stop. A
 * required group either has a default or says what is missing through `error`.
 */
export function ChoiceGroup({
  label,
  hint,
  help,
  options,
  value,
  onChange,
  required,
  error,
  outcome,
  layout = "wrap",
  className,
}: ChoiceGroupProps) {
  const sharesRow = Boolean(outcome) && !help;
  const below = sharesRow && UNDER_OUTCOME;
  const labelId = React.useId();
  const errorId = React.useId();
  const groupRef = React.useRef<HTMLDivElement>(null);
  const chosenIndex = options.findIndex((option) => option.id === value);

  // Arrow keys move the choice, and moving it moves the focus with it — that
  // is what a radio group does, and what a row of buttons did not.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0 || options.length === 0) return;
    e.preventDefault();
    const from = chosenIndex === -1 ? (step > 0 ? -1 : 0) : chosenIndex;
    const next = (from + step + options.length) % options.length;
    onChange(options[next].id);
    const radios =
      groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[next]?.focus();
  };

  const body = (
    <>
      {hint && <p className={cn("text-xs text-on-muted", below)}>{hint}</p>}
      <div
        ref={groupRef}
        role="radiogroup"
        aria-labelledby={labelId}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-errormessage={error ? errorId : undefined}
        onKeyDown={handleKeyDown}
        className={cn(
          layout === "grid"
            ? // Three columns leave a phone too narrow for a sentence, so
              // options that explain themselves stack there.
              cn(
                "grid gap-2",
                options.some((option) => option.description)
                  ? "grid-cols-1 sm:grid-cols-3"
                  : "grid-cols-3",
              )
            : layout === "grid2"
              ? "grid grid-cols-1 sm:grid-cols-2 gap-2"
              : layout === "pair"
                ? "grid grid-cols-2 gap-2"
                : "flex flex-wrap gap-2",
          below,
        )}
      >
        {options.map((option, index) => {
          const chosen = option.id === value;
          return (
            <Button
              key={option.id}
              type="button"
              role="radio"
              size="content"
              variant="outline"
              aria-checked={chosen}
              // One tab stop for the group. With nothing chosen yet the first
              // option holds it, so Tab still reaches the question.
              tabIndex={chosen || (chosenIndex === -1 && index === 0) ? 0 : -1}
              onClick={() => onChange(option.id)}
              className={cn(
                // A chip's `py-1` alone is 26px.
                "hit-y min-h-control-sm transition-colors md:min-h-0",
                layout === "wrap"
                  ? "rounded-full px-3 py-1"
                  : "rounded-lg px-3 py-2",
                (layout === "grid" || layout === "grid2") && "text-left",
                option.description
                  ? "flex-col items-start justify-start text-sm"
                  : "text-xs",
                chosen
                  ? (option.selectedClassName ?? SELECTED_DEFAULT)
                  : UNSELECTED,
              )}
            >
              <span className="block font-medium">{option.label}</span>
              {option.description && (
                <span className="mt-0.5 block text-xs font-normal">
                  {option.description}
                </span>
              )}
            </Button>
          );
        })}
      </div>
      {error && (
        <p
          id={errorId}
          role="alert"
          className={cn("text-xs text-on-danger", below)}
        >
          {error}
        </p>
      )}
      {outcome && (
        <p
          className={cn(
            "pt-2.5 text-xs text-on-muted",
            sharesRow && "sm:[@media(max-height:500px)]:pt-0",
          )}
        >
          {outcome}
        </p>
      )}
    </>
  );

  if (help) {
    return (
      <HelpField
        label={label}
        help={help}
        labelId={labelId}
        required={required}
        className={className}
      >
        {body}
      </HelpField>
    );
  }

  return (
    <div
      className={cn("w-full space-y-1.5", sharesRow && OUTCOME_ROW, className)}
    >
      <p id={labelId} className={FIELD_LABEL_CLASS}>
        {label}
        {required && <RequiredStar />}
      </p>
      {body}
    </div>
  );
}
