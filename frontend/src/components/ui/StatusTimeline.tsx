import { Fragment } from "react";
import { cn } from "@/lib/utils";

export interface StatusTimelineStep {
  key: string;
  label: string;
  date: string | null;
  /** The person who made this step, when the history names one. */
  actor?: string | null;
  state: "complete" | "current" | "upcoming";
}

interface StatusTimelineProps {
  title: string;
  steps: StatusTimelineStep[];
  /** Renders a step's date; owns the empty case (usually an em dash). */
  formatDate: (dateStr: string | null) => string;
  /** Side by side at a phone's width too, each step's words under its dot. */
  across?: boolean;
}

/**
 * The first step stands at the left edge, the last one at the right. A step is
 * never narrower than its longest word, so four of them still share a phone.
 */
function StepsAcross({
  title,
  steps,
  formatDate,
}: Omit<StatusTimelineProps, "across">) {
  const last = steps.length - 1;
  const line = "absolute top-1 h-0.5";
  const color = (passed: boolean) => (passed ? "bg-primary-600" : "bg-border");
  return (
    <ol aria-label={title} className="flex">
      {steps.map((step, index) => {
        const reached = step.state !== "upcoming";
        return (
          <li
            key={step.key}
            aria-current={step.state === "current" ? "step" : undefined}
            className={cn(
              "relative flex flex-1 flex-col items-center text-center",
              index > 0 && "pl-1",
              index === 0 && "items-start text-left",
              index === last && "items-end text-right",
            )}
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  line,
                  "left-0",
                  index === last ? "right-0" : "right-1/2",
                  color(reached),
                )}
              />
            )}
            {index < last && (
              <span
                aria-hidden="true"
                className={cn(
                  line,
                  "right-0",
                  index === 0 ? "left-0" : "left-1/2",
                  color(step.state === "complete"),
                )}
              />
            )}
            <span
              aria-hidden="true"
              className={cn(
                "relative h-2.5 w-2.5 rounded-full",
                color(reached),
                step.state === "current" && "ring-4 ring-primary-100",
              )}
            />
            <span
              className={cn(
                "mt-1.5 hyphens-auto break-words text-xs font-medium",
                reached ? "text-on" : "text-on-muted",
                step.state === "current" && "text-primary-700",
              )}
            >
              {step.label}
            </span>
            {step.date && (
              <span className="text-xs text-on-muted">
                {/* Four whole dates are wider than a small phone: the year may
                    go under the day and month. */}
                {formatDate(step.date)
                  .split(/(?=\b\d{4}$)/)
                  .map((part, i) => (
                    <Fragment key={part}>
                      {i > 0 && <wbr />}
                      {part}
                    </Fragment>
                  ))}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Where a record is in its lifecycle, drawn the same way everywhere.
 *
 * Documents had this axis and purchase orders did not, so two screens showing
 * the same kind of thing read as two products. The steps and their
 * vocabulary belong to the caller; this owns only the drawing.
 *
 * Vertical on phones: three long step labels plus dots and connectors exceed
 * 390px in a row, and the last label was the one clipped.
 */
export function StatusTimeline({
  title,
  steps,
  formatDate,
  across = false,
}: StatusTimelineProps) {
  if (across) return <StepsAcross {...{ title, steps, formatDate }} />;
  return (
    <div className="pt-4 border-t border-border space-y-3">
      <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
        {title}
      </p>

      <ol
        aria-label={title}
        className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-0"
      >
        {steps.map((step, index) => {
          const isComplete = step.state === "complete";
          const isCurrent = step.state === "current";

          return (
            <li
              key={step.key}
              aria-current={isCurrent ? "step" : undefined}
              className="flex items-start gap-2.5 sm:flex-1"
            >
              <span
                aria-hidden="true"
                className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                  isCurrent
                    ? "bg-primary-600 ring-4 ring-primary-100"
                    : isComplete
                      ? "bg-primary-600"
                      : "bg-border"
                }`}
              />
              <div className="min-w-0">
                <p
                  className={`text-sm font-medium ${
                    isCurrent
                      ? "text-primary-700"
                      : isComplete
                        ? "text-on"
                        : "text-on-muted"
                  }`}
                >
                  {step.label}
                </p>
                <p className="text-xs text-on-muted">
                  {formatDate(step.date)}
                  {step.actor ? ` · ${step.actor}` : ""}
                </p>
              </div>
              {index < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`mx-2 mt-2.5 h-px flex-1 hidden sm:block ${
                    isComplete ? "bg-primary-300" : "bg-border"
                  }`}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
