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
        <StepRow
          // Steps have no identity until saved; their order is what they are.
          key={index}
          step={step}
          number={index + 1}
          onChange={(patch) => update(index, patch)}
          onRemove={() => onChange(steps.filter((_, i) => i !== index))}
        />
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

function StepRow({
  step,
  number,
  onChange,
  onRemove,
}: {
  step: DraftStep;
  number: number;
  onChange: (patch: Partial<DraftStep>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("maker");
  const index = number - 1;
  return (
    <div className="flex flex-wrap items-start gap-2">
      <span className="w-5 shrink-0 pt-2.5 text-sm font-medium text-on-muted">
        {number}.
      </span>
      <MarkdownEditor
        value={step.text}
        onChange={(text) => onChange({ text })}
        rows={3}
        // Wide enough for the toolbar to stay on one line; narrower than
        // that, the durations wrap under the text instead of squeezing it.
        className="min-w-[min(20rem,calc(100%-2rem))] flex-1"
        aria-label={t("detail.processStepsEditStep", { number })}
        data-testid={`maker-new-recipe-step-${index}`}
      />
      <div className="flex flex-wrap items-end gap-2">
        <StepDurationInput
          label={t("steps.work")}
          ariaLabel={t("detail.processStepMinutesLabel", { number })}
          minutes={step.minutes}
          onChange={(minutes) => onChange({ minutes })}
          testId={`maker-new-recipe-step-minutes-${index}`}
        />
        <StepDurationInput
          label={t("steps.wait")}
          ariaLabel={t("steps.waitOf", { number })}
          minutes={step.wait}
          onChange={(wait) => onChange({ wait })}
          testId={`maker-new-recipe-step-wait-${index}`}
        />
        {/* ui-pattern: destructive-as-neutral — the step lives in the
            unsaved form; nothing is written until the recipe is saved */}
        <Button
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={t("newRecipe.removeStep", { number })}
        >
          <Trash2 size={16} className="text-red-500" />
        </Button>
      </div>
    </div>
  );
}
