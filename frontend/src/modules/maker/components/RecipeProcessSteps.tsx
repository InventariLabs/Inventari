import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { useCanManage } from "@/hooks/useCanWrite";
import { useFormGuard } from "@/module-sdk";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { useUpdateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import type { MakerRecipe } from "@/modules/maker/types/maker";

interface RecipeProcessStepsProps {
  recipe: MakerRecipe;
}

/** A step while it is being edited: the time is a text field too. */
interface DraftStep {
  text: string;
  minutes: string;
}

function toDraft(steps: MakerRecipe["process_steps"]): DraftStep[] {
  return (steps ?? []).map((step) => ({
    text: step.text,
    minutes: step.minutes ?? "",
  }));
}

/**
 * Ordered how-to steps for a recipe.
 *
 * The edit affordance is a labelled button, not a bare pencil icon: the
 * section must not look read-only, or nobody finds the only way to write
 * the process down. A step is an instruction, so it is written in the shared
 * Markdown editor (several lines, bold, lists, a preview) and read rendered.
 * Each step carries how long it takes, because that time at the production
 * settings' hourly rate is the batch's labour cost — the line the cost tab
 * shows beside the fixed ones.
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
        : [{ text: newStep.trim(), minutes: newMinutes.trim() }];
    const cleaned = [...draft, ...pending]
      .filter((step) => step.text.trim() !== "")
      .map((step) => ({
        text: step.text.trim(),
        minutes: step.minutes.trim() === "" ? null : step.minutes.trim(),
      }));
    try {
      await updateRecipe.mutateAsync({
        recipeId: recipe.id,
        data: { process_steps: cleaned },
      });
      setDraft(null);
      setNewStep("");
      setNewMinutes("");
      toast.success(t("detail.processStepsSaved"));
    } catch (err) {
      toast.error(extractApiError(err, t("detail.processStepsSaveFailed")));
    }
  }

  function closeEditor() {
    setDraft(null);
    setNewStep("");
    setNewMinutes("");
    setConfirmingClose(false);
  }

  function addStep() {
    if (draft === null || newStep.trim() === "") return;
    setDraft([...draft, { text: newStep.trim(), minutes: newMinutes.trim() }]);
    setNewStep("");
    setNewMinutes("");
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
                    {t("detail.processStepMinutes", {
                      minutes: step.minutes,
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
                // The text keeps the width it needs; on a phone the minutes
                // and the delete button wrap under it instead of squeezing it.
                className="min-w-48 flex-1"
                aria-label={t("detail.processStepsEditStep", {
                  number: idx + 1,
                })}
                data-testid={`maker-steps-edit-${idx}`}
              />
              <Input
                wrapperClassName="w-20"
                type="number"
                min="0"
                step="1"
                value={step.minutes}
                onChange={(e) =>
                  setDraft(
                    draft.map((s, i) =>
                      i === idx ? { ...s, minutes: e.target.value } : s,
                    ),
                  )
                }
                className="text-sm"
                aria-label={t("detail.processStepMinutesLabel", {
                  number: idx + 1,
                })}
                data-testid={`maker-steps-minutes-${idx}`}
              />
              <span className="shrink-0 text-xs text-on-muted pt-2.5">
                {t("detail.minutesShort")}
              </span>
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
            <Input
              wrapperClassName="w-20"
              type="number"
              min="0"
              step="1"
              value={newMinutes}
              onChange={(e) => setNewMinutes(e.target.value)}
              placeholder={t("detail.minutesPlaceholder")}
              aria-label={t("detail.processStepMinutesLabel", {
                number: draft.length + 1,
              })}
              data-testid="maker-steps-minutes-input"
            />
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
