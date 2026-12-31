import { useTranslation } from "react-i18next";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { StepItem } from "@/modules/maker/components/StepLine";
import { useMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { formatDuration } from "@/modules/maker/lib/duration";
import { finishTitle } from "@/modules/maker/lib/finishTitle";
import { momentWords } from "@/modules/maker/lib/momentWords";
import { outputKind } from "@/modules/maker/lib/outputUnit";
import { runSchedule } from "@/modules/maker/lib/runSchedule";
import { useOrgNow } from "@/modules/maker/hooks/useOrgNow";

/**
 * The recipe's steps as they will follow the start, with the day each falls on,
 * and last the weighing of what came out, which a recipe without steps has too.
 */
export function StepsAhead({
  recipeId,
  day,
  today,
  unit,
}: {
  recipeId: string | null;
  /** The day the run starts. */
  day: string;
  today: string;
  /** What the output is counted in. */
  unit: string | null;
}) {
  const { t, i18n } = useTranslation("maker");
  const {
    data: recipe,
    isLoading,
    isError,
    error,
    refetch,
  } = useMakerRecipe(recipeId ?? undefined);
  const { data: categories } = useUoms();
  const now = useOrgNow();
  const steps = recipe?.process_steps ?? [];
  const schedule = runSchedule(steps, {
    day: day || today,
    // A run starting another day has no hour to count from.
    time: day === today ? now.time : null,
  });
  const when = (moment: (typeof schedule)["finish"]) =>
    momentWords(t, moment, today, i18n.language, true);
  // Without the recipe the line would read as one that has no steps.
  if (isError && !recipe) {
    return (
      <StepItem state="ahead">
        <InlineQueryError error={error} onRetry={() => void refetch()} />
      </StepItem>
    );
  }
  if (isLoading) {
    return (
      <StepItem state="ahead">
        <p className="text-on-muted" role="status">
          {t("detail.loading")}
        </p>
      </StepItem>
    );
  }
  return (
    <>
      {steps.map((step, index) => {
        const takes =
          Number(step.wait_minutes ?? 0) || Number(step.minutes ?? 0);
        const falls = schedule.steps[index];
        return (
          <StepItem
            key={`${index}-${step.text}`}
            state="ahead"
            number={index + 2}
            day={falls && when(falls)}
            data-testid={`maker-step-ahead-${index}`}
          >
            <MarkdownView text={step.text ?? ""} />
            <p className="text-xs text-on-secondary">
              <span className="md:hidden">
                {falls && when(falls)}
                {takes > 0 && ", "}
              </span>
              {takes > 0 && formatDuration(t, takes)}
            </p>
          </StepItem>
        );
      })}
      <StepItem
        state="ahead"
        number={steps.length + 2}
        day={when(schedule.finish)}
        data-testid="maker-step-ahead-finish"
      >
        {finishTitle(t, outputKind(categories, unit))}
        <p className="text-xs text-on-secondary md:hidden">
          {when(schedule.finish)}
        </p>
      </StepItem>
    </>
  );
}
