import { useTranslation } from "react-i18next";
import { formatDate } from "@/utils/helpers";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** A run's steps to read back: the day each was done, or that it was not. */
export function StepDays({
  steps,
}: {
  steps: NonNullable<ProductionOrder["steps"]>;
}) {
  const { t } = useTranslation("maker");
  return (
    <ul className="divide-y divide-border">
      {steps.map((step, index) => (
        <li
          key={`${index}-${step.text}`}
          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 break-inside-avoid"
        >
          <MarkdownView
            text={step.text ?? ""}
            className="min-w-0 break-words print:text-black"
          />
          <span
            className="ml-auto text-xs text-on-muted print:text-black tabular-nums"
            data-testid={`maker-step-${index}-day`}
          >
            {step.done_on
              ? formatDate(step.done_on)
              : t("progress.stepNotDone")}
          </span>
        </li>
      ))}
    </ul>
  );
}
