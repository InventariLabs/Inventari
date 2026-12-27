import { extractApiError } from "@/lib/errors";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { format, parseISO } from "date-fns";
import { Sheet, SheetBody, SheetTitle } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { dateFnsLocale } from "@/modules/recipes/dateFnsLocale";
import { formatDateRange, todayIso } from "@/utils/formatters";
import {
  useMealPlans,
  useAddMealPlanEntry,
} from "@/modules/recipes/hooks/useMealPlans";
import type { Recipe } from "@/modules/recipes/types/core";
import type { MealSlot } from "@/modules/recipes/types/mealplans";
import { QueryFailure } from "@/components/ui/QueryResult";

const SLOT_KEYS: Record<MealSlot, string> = {
  BREAKFAST: "breakfast",
  LUNCH: "lunch",
  DINNER: "dinner",
  SNACK: "snack",
};

function daysBetween(start: string, end: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cursor.getTime() <= last.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

interface MealPlanPickerModalProps {
  open: boolean;
  onClose: () => void;
  /** The recipe to schedule into a plan. */
  recipe: Recipe;
}

/**
 * Pick plan → day → slot, then add the recipe: the reverse direction of the
 * planner's RecipePickerModal.
 */
export function MealPlanPickerModal({
  open,
  onClose,
  recipe,
}: MealPlanPickerModalProps) {
  const { t } = useTranslation("recipes");
  const navigate = useNavigate();
  const {
    data: plans = [],
    isError: plansFailed,
    error: plansError,
    refetch: refetchPlans,
  } = useMealPlans({ start_date: todayIso(), limit: 100 });
  const addEntry = useAddMealPlanEntry();

  const [planId, setPlanId] = useState("");
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState<MealSlot | "">("");
  const [submitting, setSubmitting] = useState(false);

  const plan = plans.find((p) => p.id === planId);
  const planLabel = (p: (typeof plans)[number]) =>
    `${p.name ?? t("meal_planner.unnamed_plan")} · ${formatDateRange(
      p.start_date,
      p.end_date,
    )}`;
  const days = useMemo(
    () => (plan ? daysBetween(plan.start_date, plan.end_date) : []),
    [plan],
  );

  /**
   * Answer what can be answered before asking: the plan running today or the
   * only one there is, then today if the plan covers it, and the meal of a plan
   * that runs just one.
   */
  useEffect(() => {
    if (!open || planId) return;
    const today = todayIso();
    const running = plans.find(
      (p) => p.start_date <= today && today <= p.end_date,
    );
    const only = plans.length === 1 ? plans[0] : undefined;
    const answer = running ?? only;
    if (answer) setPlanId(answer.id);
  }, [open, planId, plans]);

  useEffect(() => {
    if (!plan || date) return;
    // The day list is calendar days, so "today" is read as one too:
    // `toISOString()` answers in UTC, which in the evening is tomorrow for
    // anyone west of Greenwich.
    const today = todayIso();
    setDate(days.includes(today) ? today : (days[0] ?? ""));
  }, [plan, date, days]);

  useEffect(() => {
    if (!plan || slot) return;
    if (plan.enabled_slots.length === 1) setSlot(plan.enabled_slots[0]);
  }, [plan, slot]);

  const canSubmit = Boolean(planId && date && slot) && !submitting;

  const reset = () => {
    setPlanId("");
    setDate("");
    setSlot("");
  };

  const handleSubmit = async () => {
    if (!planId || !date || !slot) return;
    setSubmitting(true);
    try {
      await addEntry.mutateAsync({
        planId,
        data: { date, slot, recipe_id: recipe.id },
      });
      toast.success(t("meal_planner.added_to_plan"));
      reset();
      onClose();
    } catch (error) {
      toast.error(extractApiError(error, t("errors.add_to_plan_failed")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      maxWidth="md"
      aria-label={t("meal_planner.add_to_plan_title")}
    >
      <SheetBody className="p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-accent/10 text-accent">
            <CalendarPlus size={20} />
          </div>
          <div>
            <SheetTitle className="text-sm">
              {t("meal_planner.add_to_plan_title")}
            </SheetTitle>
            <p className="text-sm text-on-muted">{recipe.name}</p>
          </div>
        </div>

        {plansFailed ? (
          <QueryFailure error={plansError} onRetry={() => refetchPlans()} />
        ) : plans.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm text-on-muted">
              {t("meal_planner.no_plans_add_to_plan")}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                onClick={() => {
                  onClose();
                  navigate(`/recipes/meal-planner?new=1&recipe=${recipe.id}`);
                }}
                data-testid="meal-plan-picker-create-plan"
              >
                <CalendarPlus size={16} />
                {t("meal_planner.new_plan")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <NativeSelect
              id="meal-plan-picker-plan"
              label={t("meal_planner.select_plan")}
              value={planId}
              onChange={(e) => {
                setPlanId(e.target.value);
                setDate("");
                setSlot("");
              }}
              data-testid="meal-plan-picker-plan"
              // A closed list cuts a long name short; here it is whole.
              description={plan ? planLabel(plan) : undefined}
            >
              <option value="">{t("meal_planner.select_plan")}</option>
              {/* Name and dates: a plan's name is free text and may say nothing
                  about time. */}
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {planLabel(p)}
                </option>
              ))}
            </NativeSelect>

            {plan && (
              <>
                <NativeSelect
                  id="meal-plan-picker-day"
                  label={t("meal_planner.select_day")}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  data-testid="meal-plan-picker-day"
                >
                  <option value="">{t("meal_planner.select_day")}</option>
                  {/* With the weekday, which is what the reader chooses by, as
                      in the calendar's columns. */}
                  {days.map((d) => (
                    <option key={d} value={d}>
                      {format(parseISO(d), "EEE, d MMM", {
                        locale: dateFnsLocale(),
                      })}
                    </option>
                  ))}
                </NativeSelect>

                <NativeSelect
                  id="meal-plan-picker-slot"
                  label={t("meal_planner.select_slot")}
                  value={slot}
                  onChange={(e) => setSlot(e.target.value as MealSlot)}
                  data-testid="meal-plan-picker-slot"
                >
                  <option value="">{t("meal_planner.select_slot")}</option>
                  {plan.enabled_slots.map((s) => (
                    <option key={s} value={s}>
                      {t(`meal_planner.slots.${SLOT_KEYS[s]}`)}
                    </option>
                  ))}
                </NativeSelect>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={onClose}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                onClick={() => void handleSubmit()}
                disabled={!canSubmit}
                data-testid="meal-plan-picker-submit"
              >
                {submitting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <CalendarPlus size={16} />
                )}
                {t("meal_planner.add_to_plan")}
              </Button>
            </div>
          </>
        )}
      </SheetBody>
    </Sheet>
  );
}
