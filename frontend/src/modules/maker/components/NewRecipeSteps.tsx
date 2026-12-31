import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { useGrowWithText } from "@/module-sdk";
import { StepDurationInput } from "@/modules/maker/components/StepDurationInput";

/**
 * A step of a recipe being written; its work and its waiting are in minutes.
 */
export interface DraftStep {
  text: string;
  minutes: string;
  wait: string;
}

export const EMPTY_STEP: DraftStep = { text: "", minutes: "", wait: "" };

/** The longest text a step is saved with. */
const STEP_MAX_LENGTH = 2000;

interface NewRecipeStepsProps {
  /** The written steps and, last, the one still being typed. */
  steps: DraftStep[];
  onChange: (steps: DraftStep[]) => void;
}

/**
 * The steps of an unsaved recipe, written line after line: Enter closes the one
 * being typed and Shift+Enter breaks a line inside it.
 */
export function NewRecipeSteps({ steps, onChange }: NewRecipeStepsProps) {
  const area = useRef<HTMLDivElement>(null);
  const written = steps.slice(0, -1);
  const next = steps[steps.length - 1] ?? EMPTY_STEP;
  const fields = () =>
    area.current?.querySelectorAll<HTMLTextAreaElement>("textarea") ?? [];

  const remove = (index: number) => {
    onChange(steps.filter((_, i) => i !== index));
    fields()[fields().length - 1]?.focus();
  };

  const update = (index: number, patch: Partial<DraftStep>) =>
    onChange(
      steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    );

  return (
    <div className="space-y-3" ref={area}>
      {written.map((step, index) => (
        <StepRow
          // Steps have no identity until saved, only an order.
          key={index}
          step={step}
          number={index + 1}
          onChange={(patch) => update(index, patch)}
          // Enter on an emptied step takes it away, as on an ingredient line.
          onEnter={() => {
            if (step.text.trim()) fields()[index + 1]?.focus();
            else remove(index);
          }}
          onRemove={() => remove(index)}
        />
      ))}
      {/* A key of its own: the field stays, and keeps the focus, while the
          steps written above it grow. */}
      <StepRow
        key="next"
        step={next}
        number={steps.length}
        onChange={(patch) => update(steps.length - 1, patch)}
        onEnter={() => {
          if (next.text.trim()) onChange([...steps, EMPTY_STEP]);
        }}
      />
    </div>
  );
}

interface StepRowProps {
  step: DraftStep;
  number: number;
  onChange: (patch: Partial<DraftStep>) => void;
  onEnter: () => void;
  /** Absent for the step still being typed. */
  onRemove?: () => void;
}

function StepRow({ step, number, onChange, onEnter, onRemove }: StepRowProps) {
  const { t } = useTranslation("maker");
  const field = useRef<HTMLTextAreaElement>(null);
  useGrowWithText(field, step.text);
  const index = number - 1;
  const next = !onRemove;
  const timed = !next || step.text !== "";
  return (
    // A phone puts the times under the text, a wide screen beside it.
    <div className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 xl:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
      <span
        className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-raised text-sm font-semibold text-on-secondary"
        aria-hidden="true"
      >
        {number}
      </span>
      <Textarea
        ref={field}
        line={!next}
        // The boxed next step is one line, like the ingredient field.
        oneLine={next}
        rows={1}
        value={step.text}
        maxLength={STEP_MAX_LENGTH}
        enterKeyHint="next"
        placeholder={next ? t("newRecipe.nextStep") : undefined}
        aria-label={t("detail.processStepsEditStep", { number })}
        onChange={(e) => onChange({ text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) {
            return;
          }
          e.preventDefault();
          onEnter();
        }}
        wrapperClassName={
          timed ? "min-w-0" : "col-span-2 min-w-0 xl:col-span-3"
        }
        data-testid={`maker-new-recipe-step-${index}`}
      />
      {/* The next step is only a line until it says something. */}
      {timed && (
        <div className="col-span-2 col-start-2 row-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 xl:col-span-1 xl:col-start-3 xl:row-start-1">
          <StepDurationInput
            line
            label={t("newRecipe.work")}
            ariaLabel={t("detail.processStepMinutesLabel", { number })}
            minutes={step.minutes}
            onChange={(minutes) => onChange({ minutes })}
            testId={`maker-new-recipe-step-minutes-${index}`}
          />
          <StepDurationInput
            line
            label={t("newRecipe.waits")}
            ariaLabel={t("steps.waitOf", { number })}
            minutes={step.wait}
            onChange={(wait) => onChange({ wait })}
            testId={`maker-new-recipe-step-wait-${index}`}
          />
        </div>
      )}
      {onRemove && (
        // ui-pattern: destructive-as-neutral — the step lives in the unsaved
        // form
        <Button
          variant="ghost"
          size="icon"
          className="invisible col-start-3 row-start-1 group-hover:visible group-focus-within:visible xl:col-start-4"
          // Safari gives a pressed button no focus: the field's own would
          // leave the step, and the button would hide before the click.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onRemove}
          aria-label={t("newRecipe.removeStep", { number })}
        >
          <Trash2 size={16} className="text-red-500" />
        </Button>
      )}
    </div>
  );
}
