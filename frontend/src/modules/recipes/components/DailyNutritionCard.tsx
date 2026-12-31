import { useId, useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { MealPlan } from "@/modules/recipes/types/mealplans";
import { dateFnsLocale } from "@/modules/recipes/dateFnsLocale";
import { formatNumberLocale } from "@/utils/formatters";

interface Props {
  days: MealPlan["daily_nutrition_summary"];
}

/**
 * Per-day totals of a plan: one serving of each recipe and the whole quantity of
 * each product. Folded until asked for, since the week grid already says the
 * calories. Those come first, where a phone shows them without scrolling. Grams carry
 * one decimal and calories none, as on a recipe's card: these are estimates,
 * and two decimals widen the table past a phone. Any day with partly measured
 * recipes says so, with no "complete enough" threshold: 90% of a day's
 * ingredients can still leave a whole dish out.
 */
export function DailyNutritionCard({ days }: Props) {
  const { t } = useTranslation("recipes");
  // The weekday prefix takes the width the calories column needs on a 390 px
  // phone; the date alone still tells the days apart. The title there leaves
  // the nutrients to the column headings, or it takes a second line.
  const narrow = useMediaQuery("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (days.length === 0) return null;
  const Chevron = open ? ChevronUp : ChevronDown;
  const anyGeneric = days.some((d) => d.generic_values);
  return (
    <Card className="p-0 overflow-hidden shadow-sm">
      <h2>
        <Button
          type="button"
          variant="ghost"
          size="row"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={() => setOpen((value) => !value)}
          className="w-full justify-between px-5 py-3 text-sm font-semibold text-on-secondary focus-visible:ring-inset"
        >
          <span className="min-w-0 text-left">
            {narrow ? t("nutrition.title") : t("meal_planner.daily_nutrition")}
          </span>
          <Chevron size={16} aria-hidden="true" className="shrink-0" />
        </Button>
      </h2>
      {open && (
        <div id={bodyId} className="border-t border-border">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-on-muted border-b border-border">
                  <th className="text-left font-medium pl-2 pr-1 sm:px-5 py-2">
                    {t("meal_planner.date")}
                  </th>
                  <th className="text-right font-medium px-1 sm:px-3 py-2 whitespace-nowrap">
                    {t("nutrition.calories")}
                  </th>
                  <th className="text-right font-medium px-1 sm:px-3 py-2 whitespace-nowrap">
                    {t("nutrition.carbs")}
                  </th>
                  <th className="text-right font-medium px-1 sm:px-3 py-2 whitespace-nowrap">
                    {t("nutrition.protein")}
                  </th>
                  <th className="text-right font-medium pl-1 pr-2 sm:px-5 py-2 whitespace-nowrap">
                    {t("nutrition.fat")}
                  </th>
                </tr>
              </thead>
              {days.map((day) => (
                <tbody
                  key={day.date}
                  className="border-b border-border/50 last:border-0"
                >
                  <tr>
                    <td className="pl-2 pr-1 sm:px-5 py-2 text-on-secondary whitespace-nowrap">
                      {format(
                        parseISO(day.date),
                        narrow ? "d MMM" : "EEE d MMM",
                        {
                          locale: dateFnsLocale(),
                        },
                      )}
                    </td>
                    <td className="px-1 sm:px-3 py-2 text-right tabular-nums whitespace-nowrap font-medium text-on">
                      {day.calories_kcal != null
                        ? `${formatNumberLocale(day.calories_kcal, 0)} kcal`
                        : "–"}
                    </td>
                    <td className="px-1 sm:px-3 py-2 text-right tabular-nums whitespace-nowrap text-on-secondary">
                      {day.carbs_g != null
                        ? `${formatNumberLocale(day.carbs_g, 1)} g`
                        : "–"}
                    </td>
                    <td className="px-1 sm:px-3 py-2 text-right tabular-nums whitespace-nowrap text-on-secondary">
                      {day.protein_g != null
                        ? `${formatNumberLocale(day.protein_g, 1)} g`
                        : "–"}
                    </td>
                    <td className="pl-1 pr-2 sm:px-5 py-2 text-right tabular-nums whitespace-nowrap text-on-secondary">
                      {day.fat_g != null
                        ? `${formatNumberLocale(day.fat_g, 1)} g`
                        : "–"}
                    </td>
                  </tr>
                  {day.coverage < 1 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 sm:px-5 pb-2 -mt-1 text-xs text-on-muted"
                      >
                        {/* "For 0% of ingredients" would read as a result. */}
                        {day.coverage === 0
                          ? t("nutrition.daily_no_data")
                          : t("nutrition.incomplete_warning", {
                              pct: Math.round(day.coverage * 100),
                            })}
                      </td>
                    </tr>
                  )}
                </tbody>
              ))}
            </table>
          </div>
          <p className="px-5 py-3 text-xs text-on-muted border-t border-border">
            {anyGeneric
              ? t("nutrition.daily_estimate_generic_note")
              : t("nutrition.daily_estimate_note")}
          </p>
        </div>
      )}
    </Card>
  );
}
