import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { cn } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { formatDuration } from "@/modules/maker/lib/duration";
import {
  runTimeline,
  type TimelineEntry,
} from "@/modules/maker/lib/runTimeline";
import { weekDay } from "@/modules/maker/lib/weekDay";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const DAY_MINUTES = 1440;

/**
 * How long a step took, beside the recipe's time where the two read
 * differently. A step keeps the day it was done and no hour, so one the next
 * step followed the same day is compared only with a recipe time of days.
 */
function stepDuration(
  t: TFunction<"maker">,
  { tookDays, recipeMinutes }: TimelineEntry,
): string | null {
  if (tookDays === null) return null;
  const took = tookDays > 0 ? formatDuration(t, tookDays * DAY_MINUTES) : null;
  const recipe =
    recipeMinutes === null ? null : formatDuration(t, recipeMinutes);
  const compared =
    recipeMinutes !== null &&
    (took === null ? recipeMinutes >= DAY_MINUTES : took !== recipe);
  return compared
    ? t("finished.besideRecipe", {
        took: took ?? t("finished.sameDay"),
        recipe,
      })
    : took;
}

function finishTitle(
  t: TFunction<"maker">,
  kind: "weight" | "volume" | "count",
) {
  if (kind === "weight") return t("finished.weighOutput");
  if (kind === "volume") return t("finished.measureOutput");
  return t("finished.countOutput");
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
  const entries = runTimeline(order);
  if (entries.length === 0) return null;

  function words(entry: TimelineEntry) {
    if (entry.kind === "start") {
      const loss = order.processing_loss;
      return {
        title: t("finished.weighIngredients"),
        note: [
          loss && t("finished.wentIn", { weight: weight(t, loss.weight_in_g) }),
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
      title: <MarkdownView text={entry.text ?? ""} />,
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
          const day = entry.day && weekDay(entry.day, i18n.language);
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
                    ? "bg-success-100 text-on-success"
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
