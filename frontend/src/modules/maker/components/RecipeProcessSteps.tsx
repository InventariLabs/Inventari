import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanManage } from "@/hooks/useCanWrite";
import { useFormGuard } from "@/module-sdk";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { StepDurationInput } from "@/modules/maker/components/StepDurationInput";
import { useUpdateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { formatDuration } from "@/modules/maker/lib/duration";
import type { MakerRecipe } from "@/modules/maker/types/maker";

interface RecipeProcessStepsProps {
  recipe: MakerRecipe;
}

/** A step while it is being edited: its work and its waiting, in minutes. */
interface DraftStep {
  text: string;
  minutes: string;
  wait: string;
}

function toDraft(steps: MakerRecipe["process_steps"]): DraftStep[] {
  return (steps ?? []).map((step) => ({
    text: step.text,
    minutes: step.minutes ?? "",
    wait: step.wait_minutes ?? "",
  }));
}

/** A typed time as the step stores it: none when left empty. */
function stored(minutes: string): string | null {
  return minutes.trim() === "" ? null : minutes.trim();
}

/**
 * Ordered how-to steps for a recipe.
 *
 * The edit affordance is a labelled button, not a bare pencil icon: the
 * section must not look read-only, or nobody finds the only way to write
 * the process down. A step is an instruction, so it is written in the shared
 * Markdown editor (several lines, bold, lists, a preview) and read rendered.
 * Each step carries how long its work takes, because that time at the
 * production settings' hourly rate is the batch's labour cost — the line the
 * cost tab shows beside the fixed ones — and how long it then waits (curing,
 * drying, proving), which is not labour and costs nothing. Both are typed in
 * minutes, hours or days and kept in minutes.
 */
export function RecipeProcessSteps({ recipe }: RecipeProcessStepsProps) {
  const { t } = useTranslation("maker");
  const updateRecipe = useUpdateMakerRecipe();
  // Steps are part of the formula, and the formula decides what production
  // consumes — writing them belongs to maker:manage. Reading them stays
  // with everybody.
  const canManage = useCanManage("maker");
  // null = not editing; otherwise the draft step list.
  const [draft, setDraft] = useState<DraftStep[] | null>(null);
  const [newStep, setNewStep] = useState("");
  const [newMinutes, setNewMinutes] = useState("");
  const [newWait, setNewWait] = useState("");
  // The X with a typed, unadded step in the add row asks before it throws
  // that text away.
  const [confirmingClose, setConfirmingClose] = useState(false);

  const steps = recipe.process_steps ?? [];
  // The editor holds two fields per step — the text and its time — so leaving
  // the page mid-edit asks before the whole set is thrown away.
  useFormGuard(draft !== null, t("detail.processStepsGuard"));

  async function save() {
    if (draft === null) return;
    // A step edited down to nothing is a deletion the operator started and
    // did not finish — saving a blank line would show as an empty numbered
    // row forever.
    // The add row counts as a step: text typed there and never added with
    // "Add step" is saved with the rest, not dropped under a success toast.
    const pending: DraftStep[] =
      newStep.trim() === ""
        ? []
        : [{ text: newStep.trim(), minutes: newMinutes, wait: newWait }];
    const cleaned = [...draft, ...pending]
      .filter((step) => step.text.trim() !== "")
      .map((step) => ({
        text: step.text.trim(),
        minutes: stored(step.minutes),
        wait_minutes: stored(step.wait),
      }));
    try {
      await updateRecipe.mutateAsync({
        recipeId: recipe.id,
        data: { process_steps: cleaned },
      });
      setDraft(null);
      setNewStep("");
      setNewMinutes("");
      setNewWait("");
      toast.success(t("detail.processStepsSaved"));
    } catch (err) {
      toast.error(extractApiError(err, t("detail.processStepsSaveFailed")));
    }
  }

  function closeEditor() {
    setDraft(null);
    setNewStep("");
    setNewMinutes("");
    setNewWait("");
    setConfirmingClose(false);
  }

  function addStep() {
    if (draft === null || newStep.trim() === "") return;
    setDraft([
      ...draft,
      { text: newStep.trim(), minutes: newMinutes, wait: newWait },
    ]);
    setNewStep("");
    setNewMinutes("");
    setNewWait("");
  }

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("detail.processSteps")}
        </h3>
        {canManage &&
          (draft === null ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDraft(toDraft(steps))}
              leftIcon={
                steps.length === 0 ? <Plus size={14} /> : <Pencil size={14} />
              }
              data-testid="maker-steps-edit"
            >
              {steps.length === 0
                ? t("detail.processStepsAddFirst")
                : t("detail.processStepsEdit")}
            </Button>
          ) : (
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void save()}
                disabled={updateRecipe.isPending}
                data-testid="maker-steps-save"
              >
                {t("detail.save")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  newStep.trim() === ""
                    ? closeEditor()
                    : setConfirmingClose(true)
                }
                aria-label={t("common:actions.cancel")}
              >
                <X size={16} />
              </Button>
            </div>
          ))}
      </div>

      {draft === null ? (
        steps.length === 0 ? (
          <p className="text-sm text-on-muted">
            {t("detail.processStepsEmpty")}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {steps.map((step, idx) => (
              <li key={idx} className="flex gap-2 text-sm text-on">
                <span className="text-on-muted font-medium w-5 flex-shrink-0">
                  {idx + 1}.
                </span>
                <MarkdownView
                  text={step.text}
                  className="flex-1 min-w-0 text-on"
                />
                {step.minutes !== null && step.minutes !== undefined && (
                  <span
                    className="shrink-0 text-xs text-on-muted tabular-nums"
                    data-testid={`maker-step-minutes-${idx}`}
                  >
                    {formatDuration(t, step.minutes)}
                  </span>
                )}
                {step.wait_minutes != null && (
                  <span
                    className="shrink-0 text-xs text-on-muted tabular-nums"
                    data-testid={`maker-step-wait-${idx}`}
                  >
                    {t("steps.waits", {
                      duration: formatDuration(t, step.wait_minutes),
                    })}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )
      ) : (
        <div className="space-y-2">
          {draft.map((step, idx) => (
            <div
              key={idx}
              className="flex flex-wrap items-start gap-2 px-3 py-2 rounded-lg bg-surface-raised/40 border border-border/60"
            >
              <span className="text-on-muted font-medium w-5 flex-shrink-0 text-sm pt-2.5">
                {idx + 1}.
              </span>
              {/* Editable in place: fixing a typo in a multi-line instruction
                  does not mean deleting the step and typing the whole thing again. */}
              <MarkdownEditor
                value={step.text}
                onChange={(text) =>
                  setDraft(
                    draft.map((s, i) => (i === idx ? { ...s, text } : s)),
                  )
                }
                rows={4}
                // The text keeps the width it needs; on a phone the times
                // and the delete button wrap under it instead of squeezing it.
                className="min-w-48 flex-1"
                aria-label={t("detail.processStepsEditStep", {
                  number: idx + 1,
                })}
                data-testid={`maker-steps-edit-${idx}`}
              />
              <div className="flex flex-wrap items-end gap-2">
                <StepDurationInput
                  label={t("steps.work")}
                  ariaLabel={t("detail.processStepMinutesLabel", {
                    number: idx + 1,
                  })}
                  minutes={step.minutes}
                  onChange={(minutes) =>
                    setDraft(
                      draft.map((s, i) => (i === idx ? { ...s, minutes } : s)),
                    )
                  }
                  testId={`maker-steps-minutes-${idx}`}
                />
                <StepDurationInput
                  label={t("steps.wait")}
                  ariaLabel={t("steps.waitOf", { number: idx + 1 })}
                  minutes={step.wait}
                  onChange={(wait) =>
                    setDraft(
                      draft.map((s, i) => (i === idx ? { ...s, wait } : s)),
                    )
                  }
                  testId={`maker-steps-wait-${idx}`}
                />
              </div>
              {/* ui-pattern: destructive-as-neutral — the list being edited
                  is a draft in local state; nothing leaves the recipe until
                  the whole set is saved */}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDraft(draft.filter((_, i) => i !== idx))}
                aria-label={t("common:actions.delete")}
              >
                <Trash2 size={14} className="text-red-500" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2 pt-1">
            {/* A step is an instruction, not a label — it wraps, and Enter
                inside it means a new line. Ctrl/⌘+Enter adds the step, so the
                keyboard shortcut the single-line field had is not lost. */}
            <MarkdownEditor
              value={newStep}
              onChange={setNewStep}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  addStep();
                }
              }}
              rows={4}
              placeholder={t("detail.processStepsAddPlaceholder")}
              className="min-w-48 flex-1"
              aria-label={t("detail.processStepsAdd")}
              data-testid="maker-steps-input"
            />
            <div className="flex flex-wrap items-end gap-2">
              <StepDurationInput
                label={t("steps.work")}
                ariaLabel={t("detail.processStepMinutesLabel", {
                  number: draft.length + 1,
                })}
                minutes={newMinutes}
                onChange={setNewMinutes}
                testId="maker-steps-minutes-input"
              />
              <StepDurationInput
                label={t("steps.wait")}
                ariaLabel={t("steps.waitOf", { number: draft.length + 1 })}
                minutes={newWait}
                onChange={setNewWait}
                testId="maker-steps-wait-input"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={addStep}
              disabled={newStep.trim() === ""}
              leftIcon={<Plus size={14} />}
              className="shrink-0"
            >
              {t("detail.processStepsAdd")}
            </Button>
          </div>
          <p className="text-xs text-on-muted">{t("steps.waitHint")}</p>
        </div>
      )}
      {confirmingClose && (
        <ConfirmDialog
          open
          title={t("detail.processStepsDiscardTitle")}
          message={t("detail.processStepsDiscardMessage")}
          confirmLabel={t("detail.processStepsDiscardConfirm")}
          cancelLabel={t("detail.processStepsDiscardKeep")}
          variant="warning"
          onConfirm={closeEditor}
          onCancel={() => setConfirmingClose(false)}
        />
      )}
    </Card>
  );
}
