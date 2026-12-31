import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { cn, useOrganizationTimezone } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { formatDuration } from "@/modules/maker/lib/duration";
import { finishTitle } from "@/modules/maker/lib/finishTitle";
import { leftOutOfWeight } from "@/modules/maker/lib/putIn";
import {
  runTimeline,
  type TimelineEntry,
} from "@/modules/maker/lib/runTimeline";
import { weekDay } from "@/modules/maker/lib/weekDay";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const DAY_MINUTES = 1440;

/** A time as a person would say it: minutes, then hours, from two days up days. */
function spoken(minutes: number): number {
  let unit = 1;
  if (minutes >= 2 * DAY_MINUTES) unit = DAY_MINUTES;
  else if (minutes >= 120) unit = 60;
  return Math.round(minutes / unit) * unit;
}

/**
 * How long a step took, beside the recipe's time where the two read
 * differently. A step the next one followed on the same day, with no time kept,
 * is compared only with a recipe time of days.
 */
function stepDuration(
  t: TFunction<"maker">,
  { tookMinutes, recipeMinutes }: TimelineEntry,
): string | null {
  if (tookMinutes === null) return null;
  const took = tookMinutes > 0 ? formatDuration(t, spoken(tookMinutes)) : null;
  const compared =
    recipeMinutes !== null &&
    (took === null
      ? recipeMinutes >= DAY_MINUTES
      : spoken(tookMinutes) !== spoken(recipeMinutes));
  return compared
    ? t("finished.besideRecipe", {
        took: took ?? t("finished.sameDay"),
        recipe: formatDuration(t, spoken(recipeMinutes)),
      })
    : took;
}

/** "How it was made": the start, the recipe's steps and the finish, in a line. */
export function RunTimeline({
  order,
  outputKind,
  isPhone,
}: {
  order: ProductionOrder;
  outputKind: "weight" | "volume" | "count";
  isPhone: boolean;
}) {
  const { t, i18n } = useTranslation("maker");
  const timezone = useOrganizationTimezone();
  const entries = runTimeline(order, timezone);
  if (entries.length === 0) return null;

  function words(entry: TimelineEntry) {
    if (entry.kind === "start") {
      const loss = order.processing_loss;
      const leftOut = leftOutOfWeight(order);
      return {
        title: t("finished.weighIngredients"),
        note: [
          loss && t("finished.wentIn", { weight: weight(t, loss.weight_in_g) }),
          leftOut.length > 0 &&
            t("expectedLoss.leavesOut", { names: leftOut.join(", ") }),
          order.planned_for &&
            `${t("detail.card.plannedFor")}: ${weekDay(order.planned_for, i18n.language)}`,
        ],
      };
    }
    if (entry.kind === "finish") {
      return {
        title: finishTitle(t, outputKind),
        note: [
          t("finished.cameOut", {
            qty: formatQuantityLocalized(
              t,
              order.actual_qty,
              order.output_uom_symbol,
            ),
          }),
        ],
      };
    }
    return {
      title: <MarkdownView text={entry.text ?? ""} className="text-on" />,
      note: [stepDuration(t, entry), !entry.done && t("progress.stepNotDone")],
    };
  }

  return (
    <section
      className="space-y-4"
      aria-labelledby="run-timeline-title"
      data-testid="maker-run-timeline"
    >
      <h2
        id="run-timeline-title"
        className="text-sm font-semibold text-on md:text-base"
      >
        {t("finished.made")}
      </h2>
      <ol>
        {entries.map((entry) => {
          const { title, note } = words(entry);
          const day =
            entry.day &&
            [weekDay(entry.day, i18n.language), entry.time]
              .filter(Boolean)
              .join(", ");
          // A phone's line has no room for a column of days.
          const shown = [isPhone && day, ...note].filter(Boolean).join(" · ");
          return (
            <li
              key={entry.key}
              className="group relative flex gap-4 pb-5 last:pb-0"
              data-testid={`maker-timeline-${entry.kind}`}
            >
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-4 top-8 w-0.5 -translate-x-1/2 bg-success-600 group-last:hidden"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                  entry.done
                    ? "bg-success-600 text-surface-card"
                    : "border border-border bg-surface-card",
                )}
              >
                {entry.done && <Check size={16} />}
              </span>
              <div className="min-w-0 flex-1 pt-1.5">
                <div className="text-sm text-on [overflow-wrap:anywhere]">
                  {title}
                </div>
                {shown && <p className="text-xs text-on-muted">{shown}</p>}
              </div>
              {!isPhone && day && (
                <span className="shrink-0 pt-1.5 text-xs text-on-secondary tabular-nums">
                  {day}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
