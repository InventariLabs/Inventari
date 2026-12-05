import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";
import { StepDurationInput } from "@/modules/maker/components/StepDurationInput";

/** A step of a recipe being written: its text, its work and its waiting, in minutes. */
export interface DraftStep {
  text: string;
  minutes: string;
  wait: string;
}

export const EMPTY_STEP: DraftStep = { text: "", minutes: "", wait: "" };

interface NewRecipeStepsProps {
  steps: DraftStep[];
  onChange: (steps: DraftStep[]) => void;
}

/**
 * How the recipe is made, step by step, written before anything is saved.
 * The same fields as the recipe page's step editor: the text, the work it
 * takes and the waiting after it.
 */
export function NewRecipeSteps({ steps, onChange }: NewRecipeStepsProps) {
  const { t } = useTranslation("maker");
  const update = (index: number, patch: Partial<DraftStep>) =>
    onChange(
      steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    );

  return (
    <div className="space-y-3">
      {steps.map((step, index) => (
        <div
          // Steps have no identity until saved; their order is what they are.
          key={index}
          className="flex flex-wrap items-start gap-2"
        >
          <span className="w-5 shrink-0 pt-2.5 text-sm font-medium text-on-muted">
            {index + 1}.
          </span>
          <MarkdownEditor
            value={step.text}
            onChange={(text) => update(index, { text })}
            rows={3}
            className="min-w-48 flex-1"
            aria-label={t("detail.processStepsEditStep", {
              number: index + 1,
            })}
            data-testid={`maker-new-recipe-step-${index}`}
          />
          <div className="flex flex-wrap items-end gap-2">
            <StepDurationInput
              label={t("steps.work")}
              ariaLabel={t("detail.processStepMinutesLabel", {
                number: index + 1,
              })}
              minutes={step.minutes}
              onChange={(minutes) => update(index, { minutes })}
              testId={`maker-new-recipe-step-minutes-${index}`}
            />
            <StepDurationInput
              label={t("steps.wait")}
              ariaLabel={t("steps.waitOf", { number: index + 1 })}
              minutes={step.wait}
              onChange={(wait) => update(index, { wait })}
              testId={`maker-new-recipe-step-wait-${index}`}
            />
          </div>
          {/* ui-pattern: destructive-as-neutral — the step lives in the
              unsaved form; nothing is written until the recipe is saved */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onChange(steps.filter((_, i) => i !== index))}
            aria-label={t("newRecipe.removeStep", { number: index + 1 })}
          >
            <Trash2 size={16} className="text-red-500" />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => onChange([...steps, EMPTY_STEP])}
        leftIcon={<Plus size={14} />}
        data-testid="maker-new-recipe-add-step"
      >
        {t("detail.processStepsAdd")}
      </Button>
      <p className="text-xs text-on-muted">{t("steps.waitHint")}</p>
    </div>
  );
}
