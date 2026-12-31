import type { ReactNode, Ref } from "react";
import { Check } from "lucide-react";
import { cn } from "@/module-sdk";

/** A vertical line of steps, first to last. */
export function StepLine({
  children,
  "aria-label": label,
}: {
  children: ReactNode;
  "aria-label"?: string;
}) {
  return <ol aria-label={label}>{children}</ol>;
}

export type StepState = "done" | "current" | "ahead";

/** One step on the line: its mark, what it says and, beside it, when. */
export function StepItem({
  state,
  number,
  day,
  children,
  "data-testid": testId,
}: {
  state: StepState;
  /** The step's place in the line, shown until it is done. */
  number?: number;
  day?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <li
      className="group relative flex gap-3 pb-5 last:pb-0 md:gap-4"
      aria-current={state === "current" ? "step" : undefined}
      data-testid={testId}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute bottom-0 left-4 top-8 w-0.5 -translate-x-1/2 group-last:hidden",
          state === "done" ? "bg-success-600" : "bg-border",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
          state === "done" && "bg-success-600 text-surface-card",
          state === "current" &&
            "bg-primary-700 text-primary-foreground dark:bg-primary-800",
          state === "ahead" &&
            "border border-border bg-surface-card text-on-secondary",
        )}
      >
        {state === "done" ? <Check size={16} /> : number}
      </span>
      <div
        className={cn(
          "min-w-0 flex-1",
          state !== "current" && "flex items-start gap-3 pt-1.5",
        )}
      >
        {state === "current" ? (
          children
        ) : (
          <>
            <div className="min-w-0 flex-1 text-sm text-on [overflow-wrap:anywhere]">
              {children}
            </div>
            {day && (
              <span className="shrink-0 text-xs text-on-secondary tabular-nums max-md:hidden">
                {day}
              </span>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/**
 * The step being worked on, opened in place: what it asks, its fields, and the
 * buttons under a rule.
 */
export function StepCard({
  title,
  lead,
  children,
  footer,
  anchorRef,
  "data-testid": testId,
}: {
  title: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** For scrolling the card into view. */
  anchorRef?: Ref<HTMLElement>;
  "data-testid"?: string;
}) {
  return (
    <section
      ref={anchorRef}
      className="rounded-xl border border-primary-700 bg-surface-card [overflow-wrap:anywhere] dark:border-primary-500"
      data-testid={testId}
    >
      <div className="space-y-2 rounded-t-[11px] bg-primary-50 p-4 dark:bg-primary-950/30 md:p-6">
        <h2 className="text-base font-semibold text-on md:text-lg">{title}</h2>
        {lead}
      </div>
      {children && <div className="space-y-4 p-4 md:p-6">{children}</div>}
      {/* A phone pins the buttons to the bottom; an emptied footer is not drawn. */}
      {footer && (
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border px-4 py-3 empty:hidden md:px-6 md:py-4 [&:has(>div:only-child:empty)]:hidden">
          {footer}
        </div>
      )}
    </section>
  );
}
