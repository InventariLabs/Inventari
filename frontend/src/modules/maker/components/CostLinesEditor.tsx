import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError, extractFieldValidationError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useRecordOnPhone } from "@/module-sdk";
import { PhoneCostLines } from "@/modules/maker/components/PhoneCostLines";
import { formatMoney } from "@/utils/formatters";
import { cn } from "@/lib/utils";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useCanManage } from "@/hooks/useCanWrite";
import {
  useAddCostLine,
  useUpdateCostLine,
  useDeleteCostLine,
} from "@/modules/maker/hooks/useRecipes";
import type {
  RecipeCostLine,
  RecipeCostLineKind,
} from "@/modules/maker/types/maker";

interface CostLinesEditorProps {
  recipeId: string;
  lines: RecipeCostLine[];
  /**
   * The batch's labour, from the timed steps at the organization's hourly
   * rate. Computed by the server, so this line and the estimate agree.
   */
  labourCost?: string | null;
  /** How many minutes the labour is for, when the formula was timed. */
  labourMinutes?: number;
}

export interface DraftLine {
  /** null = new line, otherwise the id of the line being edited. */
  id: string | null;
  kind: RecipeCostLineKind;
  label: string;
  amount: string;
  /** The server's refusal of the amount, shown beside the field it names. */
  amountError?: string;
}

const KINDS: RecipeCostLineKind[] = ["LABOR", "PACKAGING", "OVERHEAD", "OTHER"];

const KIND_BADGE: Record<string, "info" | "secondary" | "warning" | "outline"> =
  {
    LABOR: "info",
    PACKAGING: "secondary",
    OVERHEAD: "warning",
    OTHER: "outline",
  };

const EMPTY_DRAFT: DraftLine = {
  id: null,
  kind: "LABOR",
  label: "",
  amount: "",
};

/**
 * The door to a new line. It asks maker:manage itself, like the reference
 * price next door, since both write through endpoints guarded by that right.
 */
function CostLineAddButton({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation("maker");
  const canManage = useCanManage("maker");
  if (!canManage) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={onAdd}
      leftIcon={<Plus size={14} />}
      className="shrink-0 whitespace-nowrap"
      data-testid="maker-cost-line-add"
    >
      {t("detail.cost.addLine")}
    </Button>
  );
}

/** What the labour of the timed steps leaves a reader to know. */
function LabourNotes({
  lines,
  draft,
  labourCost,
  labourMinutes,
  className,
}: {
  lines: RecipeCostLine[];
  draft: DraftLine | null;
  labourCost?: string | null;
  labourMinutes?: number;
  className?: string;
}) {
  const { t } = useTranslation("maker");
  return (
    <>
      {/* The computed row already holds the labour of the timed steps; a
          Labor line typed by hand is added on top of it, so say so while one
          is being typed or exists. */}
      {Number(labourCost) > 0 &&
        (draft?.kind === "LABOR" ||
          lines.some((line) => line.kind === "LABOR")) && (
          <p
            className={cn("text-xs text-on-warning", className)}
            data-testid="maker-labour-counted-twice"
          >
            {t("detail.cost.labourCountedTwice")}
          </p>
        )}

      {/* Timed steps but no labour line: the rate is zero or unset, and the
          line's absence must not read as "this formula has no labour". Say
          where the rate lives instead of leaving the reader to guess. */}
      {(labourMinutes ?? 0) > 0 && !(Number(labourCost) > 0) && (
        <p
          className={cn("text-xs text-on-muted", className)}
          data-testid="maker-labour-rate-hint"
        >
          {t("detail.cost.labourRateMissing", { minutes: labourMinutes ?? 0 })}{" "}
          <Link
            to="/maker/settings"
            className="text-accent-600 hover:underline"
          >
            {t("detail.cost.labourRateLink")}
          </Link>
        </p>
      )}
    </>
  );
}

/** The fields of a line being added or changed, with its save and cancel. */
function CostLineForm({
  draft,
  onChange,
  onSave,
  onCancel,
}: {
  draft: DraftLine;
  onChange: (draft: DraftLine) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const draftValid =
    draft.label.trim().length > 0 &&
    draft.amount.trim() !== "" &&
    !Number.isNaN(Number(draft.amount));
  return (
    <div
      className="flex flex-wrap items-start gap-2 px-3 py-2 rounded-lg bg-surface-raised/40 border border-accent-200 sm:items-center"
      data-testid="maker-cost-line-draft"
      data-holds-input
    >
      <NativeSelect
        wrapperClassName="w-32 min-w-0"
        value={draft.kind}
        onChange={(e) =>
          onChange({ ...draft, kind: e.target.value as RecipeCostLineKind })
        }
        aria-label={t("detail.cost.lineKind")}
        data-testid="maker-cost-line-kind"
      >
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`detail.cost.kind.${kind}`)}
          </option>
        ))}
      </NativeSelect>
      {/* The description takes a line of its own on a phone: sharing
          one with the kind, the amount and two buttons left it 26 px
          wide, so a cost line could not be typed. */}
      <Input
        wrapperClassName="order-first basis-full min-w-0 sm:order-none sm:basis-0 sm:grow"
        value={draft.label}
        onChange={(e) => onChange({ ...draft, label: e.target.value })}
        placeholder={t("detail.cost.lineLabelPlaceholder")}
        aria-label={t("detail.cost.lineLabel")}
        data-testid="maker-cost-line-label"
      />
      <Input
        wrapperClassName="w-28 min-w-0"
        type="number"
        step="0.01"
        min="0"
        value={draft.amount}
        onChange={(e) => {
          onChange({
            ...draft,
            amount: e.target.value,
            amountError: undefined,
          });
        }}
        error={draft.amountError}
        aria-label={t("detail.cost.lineAmount")}
        // The only money field in the app that did not say which
        // currency it was in — while the line it saves is rendered
        // right above with the organization's, three characters away.
        rightIcon={
          currency ? (
            <span className="text-on-muted text-xs">{currency}</span>
          ) : undefined
        }
        data-testid="maker-cost-line-amount"
      />
      <div className="ml-auto flex items-center gap-2">
        <Button
          size="icon"
          variant="ghost"
          onClick={onSave}
          disabled={!draftValid}
          aria-label={t("common:actions.save")}
        >
          <Check size={16} className="text-accent-600" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={onCancel}
          aria-label={t("common:actions.cancel")}
        >
          <X size={16} />
        </Button>
      </div>
    </div>
  );
}

export function CostLinesEditor({
  recipeId,
  lines,
  labourCost,
  labourMinutes,
}: CostLinesEditorProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  // The cost lines are the formula's own price, and the endpoints guard them
  // with maker:manage, as they guard the reference price above. They stay
  // readable for everybody; only their controls ask this.
  const canManage = useCanManage("maker");
  const isPhone = useRecordOnPhone();
  const { mutateAsync: addLine } = useAddCostLine();
  const { mutateAsync: updateLine } = useUpdateCostLine();
  const { mutate: deleteLine } = useDeleteCostLine();
  const [draft, setDraft] = useState<DraftLine | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RecipeCostLine | null>(
    null,
  );

  // The sum lives beside the lines it sums: the tab above does not repeat
  // this section's heading on a summary card of its own, since the reader
  // would meet the same label and the same figure twice on one screen. The heading
  // already says "/ batch", so the sum does not repeat the unit; and one
  // line is its own sum, so the figure is not printed a second time.
  const totalFixed = lines.reduce((sum, line) => sum + Number(line.amount), 0);

  async function saveDraft() {
    if (!draft) return;
    const payload = {
      kind: draft.kind,
      label: draft.label.trim(),
      amount: draft.amount.trim(),
    };
    try {
      if (draft.id === null) {
        await addLine({ recipeId, data: payload });
      } else {
        await updateLine({ recipeId, lineId: draft.id, data: payload });
      }
      setDraft(null);
      toast.success(t("detail.cost.lineSaved"));
    } catch (err) {
      const refusal = extractFieldValidationError(err, "amount");
      if (refusal) {
        setDraft({ ...draft, amountError: refusal });
        return;
      }
      toast.error(
        extractApiError(
          err,
          t("detail.cost.lineSaveFailed", {
            defaultValue: "Failed to save the extra cost",
          }),
        ),
      );
    }
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    deleteLine(
      { recipeId, lineId: pendingDelete.id },
      {
        onSuccess: () => {
          toast.success(t("detail.cost.lineDeleted"));
          setPendingDelete(null);
        },
        onError: (err) => {
          toast.error(
            extractApiError(
              err,
              t("detail.cost.lineDeleteFailed", {
                defaultValue: "Failed to delete the extra cost",
              }),
            ),
          );
          setPendingDelete(null);
        },
      },
    );
  }

  const kindName = (line: RecipeCostLine) =>
    t(`detail.cost.kind.${line.kind}`, { defaultValue: line.kind });
  const editLine = (line: RecipeCostLine) =>
    setDraft({
      id: line.id,
      kind: line.kind as RecipeCostLineKind,
      label: line.label,
      amount: line.amount,
    });
  const draftForm = draft && (
    <CostLineForm
      draft={draft}
      onChange={setDraft}
      onSave={saveDraft}
      onCancel={() => setDraft(null)}
    />
  );
  const confirm = (
    <ConfirmDialog
      open={pendingDelete !== null}
      title={t("detail.cost.deleteConfirm.title")}
      message={t("detail.cost.deleteConfirm.description", {
        label: pendingDelete?.label ?? "",
      })}
      confirmLabel={t("common:actions.delete")}
      cancelLabel={t("common:actions.cancel")}
      onConfirm={confirmDelete}
      onCancel={() => setPendingDelete(null)}
      variant="danger"
    />
  );

  if (isPhone) {
    return (
      <>
        <PhoneCostLines
          kindName={kindName}
          lines={lines}
          total={totalFixed}
          labourCost={labourCost}
          labourMinutes={labourMinutes}
          notes={
            <LabourNotes
              lines={lines}
              draft={draft}
              labourCost={labourCost}
              labourMinutes={labourMinutes}
              className="py-3"
            />
          }
          draftId={draft ? draft.id : undefined}
          draftForm={draftForm}
          canManage={canManage}
          onAdd={() => setDraft({ ...EMPTY_DRAFT })}
          onEdit={editLine}
          onDelete={setPendingDelete}
        />
        {confirm}
      </>
    );
  }

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="whitespace-nowrap text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("detail.cost.fixedCosts")}
        </h3>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          {lines.length > 1 && (
            <p className="whitespace-nowrap text-sm font-medium text-on tabular-nums">
              {formatMoney(totalFixed, currency, i18n.language)}
            </p>
          )}
          {draft === null && (
            <CostLineAddButton onAdd={() => setDraft({ ...EMPTY_DRAFT })} />
          )}
        </div>
      </div>

      {/* The computed labour line sits beside the fixed ones: it is part of
          what the batch costs, but nobody types it — it is the steps' time at
          the rate in production settings. Read-only, and only while there is
          something to read: an untimed formula says so by leaving the row
          out, not by claiming its labour was free. */}
      {labourCost !== null &&
        labourCost !== undefined &&
        Number(labourCost) > 0 && (
          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 rounded-lg bg-accent-50/40 border border-accent-200/60 dark:bg-accent-900/10 dark:border-accent-800/40"
            data-testid="maker-computed-labour"
          >
            <Badge variant="info">{t("detail.cost.kind.LABOR")}</Badge>
            <span className="flex-1 min-w-[7rem] break-words text-sm text-on">
              {t("detail.cost.labourFromSteps")}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-on-muted">
                {t("detail.cost.labourTime", { minutes: labourMinutes ?? 0 })}
              </span>
              <span className="text-sm font-medium text-on">
                {formatMoney(labourCost, currency, i18n.language)}
              </span>
            </div>
          </div>
        )}

      <LabourNotes
        lines={lines}
        draft={draft}
        labourCost={labourCost}
        labourMinutes={labourMinutes}
      />

      {lines.length === 0 && draft === null && !(Number(labourCost) > 0) ? (
        <p className="text-sm text-on-muted">{t("detail.cost.noFixed")}</p>
      ) : (
        <div className="space-y-2">
          {lines.map((line) => {
            return (
              <div
                key={line.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 rounded-lg bg-surface-raised/40 border border-border/60"
              >
                <Badge variant={KIND_BADGE[line.kind] ?? "secondary"}>
                  {kindName(line)}
                </Badge>
                <span className="flex-1 min-w-[7rem] break-words text-sm text-on">
                  {line.label}
                </span>
                {/* The amount and the actions travel as one group: on a
                    320px row they drop under the label together rather
                    than leaving it a few pixels wide. */}
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-sm font-medium text-on">
                    {formatMoney(line.amount, currency, i18n.language)}
                  </span>
                  {canManage && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => editLine(line)}
                        aria-label={t("detail.edit")}
                      >
                        <Pencil size={14} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghostDanger"
                        onClick={() => setPendingDelete(line)}
                        aria-label={t("common:actions.delete")}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {draftForm}
        </div>
      )}

      {confirm}
    </Card>
  );
}
