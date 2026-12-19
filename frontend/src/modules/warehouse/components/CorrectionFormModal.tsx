import { useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { LineQuantityStepper } from "./LineQuantityStepper";
import {
  ReasonCodeField,
  reasonIsComplete,
} from "@/modules/shared/components/ReasonCodeField";
import {
  CORRECTION_REASON_CODES,
  type CorrectionReasonCode,
} from "@/modules/warehouse/reasonCodes";
import { useDiscardGuard } from "@/hooks/useDiscardGuard";
import { DiscardDraftDialog } from "@/components/ui/DiscardDraftDialog";
import { Sheet } from "@/components/ui/Sheet";
import {
  correctionStockSign,
  type WarehouseDocument,
} from "@/modules/warehouse/types";
import { useCreateCorrection } from "@/modules/warehouse/hooks/useDocuments";
import { useQuantityStepCheck } from "@/hooks/useUomPrecision";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantity } from "@/utils/formatters";

interface CorrectionLineDraft {
  original_line_number: number;
  line_name: string;
  original_quantity: number;
  /** What a correction can still take off the line (the server's answer). */
  removable_quantity: number;
  /** The part of the line held back, and what holds the ceiling below the
   * executed quantity: a draft already restating the line, or what the
   * shelf still holds. */
  held_quantity: number;
  on_shelf_quantity: number | null;
  held_by: { number: string; type: string; status: string } | null;
  quantity_delta: number;
  /** The line's unit — what the delta is counted in, and its step. */
  uom_id: string | null;
  /** The same unit as the reader sees it beside every quantity. */
  uom_symbol: string | null;
  notes: string;
}

interface CorrectionFormModalProps {
  document: WarehouseDocument;
  onClose: () => void;
}

/**
 * Which way a difference moves stock, in the words of the corrected document.
 * A write-off issues nothing to anybody, so it has a sentence of its own.
 */
function DirectionHelp({ originalType }: { originalType: string }) {
  const { t } = useTranslation("warehouse");
  if (originalType === "SCRAP") return t("corrections.directionWriteOff");
  return correctionStockSign(originalType) < 0
    ? t("corrections.directionDispatch")
    : t("corrections.directionReceipt");
}

export function CorrectionFormModal({
  document,
  onClose,
}: CorrectionFormModalProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  const navigate = useNavigate();

  const [generalNotes, setGeneralNotes] = useState("");
  const [reasonCode, setReasonCode] = useState<CorrectionReasonCode | "">("");
  const [triedToSubmit, setTriedToSubmit] = useState(false);
  const [lines, setLines] = useState<CorrectionLineDraft[]>(
    document.lines.map((line) => ({
      original_line_number: line.line_number ?? 1,
      line_name: line.name ?? line.barcode ?? `Line ${line.line_number ?? 1}`,
      original_quantity: Number(line.done_quantity ?? line.quantity ?? 0),
      removable_quantity: Number(
        line.returnable_quantity ?? line.done_quantity ?? line.quantity ?? 0,
      ),
      held_quantity: Number(line.held_quantity ?? 0),
      on_shelf_quantity:
        line.returnable_on_shelf != null
          ? Number(line.returnable_on_shelf)
          : null,
      held_by: line.returnable_held_by
        ? {
            number: line.returnable_held_by.number,
            type: line.returnable_held_by.type,
            status: line.returnable_held_by.status,
          }
        : null,
      quantity_delta: 0,
      uom_id: line.uom_id ?? null,
      uom_symbol: line.uom?.symbol ?? null,
      notes: "",
    })),
  );

  const createMutation = useCreateCorrection();

  // A correction rewrites recorded history; the quantities and the reason the
  // reader has entered are work, so every exit asks before dropping them.
  const isDirty =
    reasonCode !== "" ||
    generalNotes.trim() !== "" ||
    lines.some((l) => l.quantity_delta !== 0 || l.notes.trim() !== "");
  const discard = useDiscardGuard(
    isDirty,
    onClose,
    t("warehouse:corrections.guardName"),
  );

  const updateDelta = (index: number, delta: number) => {
    // clearing the field to retype a number yields Number("") = NaN,
    // which survived the old clamp, counted as a change, and was posted as
    // null. A number past what can be removed stays as typed and is flagged
    // on the line, never silently rewritten into another number.
    const safeDelta = Number.isFinite(delta) ? delta : 0;
    setLines((prev) =>
      prev.map((line, i) =>
        i === index ? { ...line, quantity_delta: safeDelta } : line,
      ),
    );
  };

  const updateLineNotes = (index: number, notes: string) => {
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, notes } : line)),
    );
  };

  const amount = (line: CorrectionLineDraft, quantity: number) =>
    formatQuantity(quantity, unitLabel(t, line.uom_symbol, quantity));

  // Why the line offers less than it executed. The ceiling is the server's
  // answer: an earlier draft may still hold part of the line, or the shelf
  // may hold less than the receipt brought. Saying it here keeps a person
  // from reading "at most 0" as a refusal with no way forward.
  const limitReasons = (line: CorrectionLineDraft): string[] => {
    if (line.removable_quantity >= line.original_quantity) return [];
    const reasons: string[] = [];
    if (line.held_by) {
      const number = { number: line.held_by.number };
      if (line.held_by.status !== "DRAFT") {
        reasons.push(t("corrections.limitByDocument", number));
      } else if (line.held_by.type === "CORRECTION") {
        reasons.push(t("corrections.limitByDraftCorrection", number));
      } else {
        reasons.push(t("corrections.limitByDraftReturn", number));
      }
    }
    if (line.on_shelf_quantity != null) {
      reasons.push(
        t("corrections.limitOnShelf", {
          quantity: amount(line, line.on_shelf_quantity),
        }),
      );
    }
    if (line.held_quantity > 0) {
      reasons.push(
        t("corrections.limitHeld", {
          quantity: amount(line, line.held_quantity),
        }),
      );
    }
    if (reasons.length === 0) {
      reasons.push(t("corrections.limitTaken"));
    }
    return reasons;
  };

  const changedLines = lines.filter((l) => l.quantity_delta !== 0);
  const hasChanges = changedLines.length > 0;
  // A delta the unit cannot hold is refused by the service and always was —
  // but the field showed it, the button stayed live, and the refusal arrived
  // after the click. The magnitude is what the unit measures: a delta is
  // signed by design.
  const stepCheck = useQuantityStepCheck();
  const offStepLine = changedLines.some(
    (line) =>
      stepCheck(Math.abs(line.quantity_delta), { uomId: line.uom_id }) !== "",
  );
  // The negative side is bounded by what the document says can still be
  // taken back. A typed figure past it is flagged on the line and holds the
  // button back instead of being saved as a different number.
  const belowLimitLine = changedLines.some(
    (line) => line.quantity_delta < -line.removable_quantity,
  );
  // a correction rewrites recorded history and lands in the register,
  // so an empty reason is worse than an empty rejection note — require it.
  // The code is what a report can count; the note carries the rest.
  const reasonComplete = reasonIsComplete(reasonCode, generalNotes);

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="3xl"
      aria-label={t("corrections.createTitle")}
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 sm:p-5 border-b border-border flex-shrink-0">
        <div>
          <h2 className="font-semibold text-on">
            {t("corrections.createTitle")}
          </h2>
          <p className="text-xs text-on-secondary mt-0.5">
            {t("corrections.createSubtitle", { number: document.number })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={discard.requestClose}
          aria-label={t("common:actions.close")}
        >
          <X size={18} />
        </Button>
      </div>

      {/* Lines */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
        {/* Warning banner: it scrolls with the lines, so on a phone it does not
        take a fixed share of the screen from them. */}
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-950/20 px-3 py-2.5">
          <AlertTriangle
            size={15}
            className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
          />
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("corrections.warning")}{" "}
            {/* Which way a difference moves stock depends on the document it
          corrects: the banner says so before the reader types one. */}
            <DirectionHelp originalType={document.type} />
          </p>
        </div>

        {lines.map((line, index) => (
          <div
            key={line.original_line_number}
            className="rounded-xl border border-border bg-surface-raised p-3 space-y-2"
          >
            {/* On a phone the name takes a row of its own and wraps; beside
                the two quantities it would be cut. */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="min-w-0 basis-full break-words text-sm font-medium text-on sm:flex-1 sm:basis-0 sm:truncate">
                {line.line_name}
              </span>
              <span className="text-xs text-on-secondary shrink-0">
                {t("corrections.executed")}:{" "}
                {amount(line, line.original_quantity)}
              </span>
              <span className="text-xs text-on-secondary shrink-0">
                {t("corrections.minDelta", {
                  max: amount(line, line.removable_quantity),
                })}
              </span>
            </div>

            {limitReasons(line).map((reason) => (
              <p key={reason} className="text-xs text-on-secondary">
                {reason}
              </p>
            ))}

            <div className="flex items-start gap-2">
              <span className="flex h-11 md:h-10 items-center text-xs text-on-secondary w-14 shrink-0">
                {t("corrections.delta")}
              </span>
              <LineQuantityStepper
                value={line.quantity_delta}
                // A field holding no number is a delta of zero — the window's
                // own meaning for "cleared", not the field's.
                onChange={(next) => updateDelta(index, next ?? 0)}
                min={-line.removable_quantity}
                error={
                  line.quantity_delta < -line.removable_quantity
                    ? t("corrections.overMinDelta", {
                        max: amount(line, line.removable_quantity),
                      })
                    : undefined
                }
                uomId={line.uom_id}
                label={t("corrections.delta")}
                className={
                  line.quantity_delta < 0
                    ? "text-red-600 dark:text-red-400"
                    : line.quantity_delta > 0
                      ? "text-accent-600 dark:text-accent-400"
                      : ""
                }
              />
              {line.quantity_delta !== 0 && (
                <span
                  className={`flex h-11 md:h-10 items-center text-xs font-medium ${
                    line.quantity_delta < 0
                      ? "text-red-600 dark:text-red-400"
                      : "text-accent-600 dark:text-accent-400"
                  }`}
                >
                  {line.quantity_delta > 0 ? "+" : ""}
                  {amount(line, line.quantity_delta)}
                </span>
              )}
            </div>

            {line.quantity_delta !== 0 && (
              <Input
                aria-label={t("corrections.lineNotesPlaceholder")}
                placeholder={t("corrections.lineNotesPlaceholder")}
                value={line.notes}
                onChange={(e) => updateLineNotes(index, e.target.value)}
                className="text-xs"
              />
            )}
          </div>
        ))}
        <ReasonCodeField
          testId="correction-reason"
          label={t("reasons.correction.label")}
          codes={CORRECTION_REASON_CODES}
          labelFor={(c) => t(`reasons.correction.codes.${c}`)}
          code={reasonCode}
          onCodeChange={setReasonCode}
          note={generalNotes}
          onNoteChange={setGeneralNotes}
          showErrors={triedToSubmit}
        />
      </div>

      {/* Footer: the reason is part of the scrolling form, so only the buttons stay fixed */}
      <div className="flex-shrink-0 border-t border-border p-4 sm:p-5 space-y-3">
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={discard.requestClose}>
            {t("common:form.cancel")}
          </Button>
          <Button
            onClick={() => {
              // The button no longer answers for the reason: it counts lines,
              // so a disabled one with "Create correction (2)" on it read as
              // "not enough lines". Pressing it now says what is missing.
              setTriedToSubmit(true);
              if (!reasonComplete || reasonCode === "") return;
              createMutation.mutate(
                {
                  corrects_document_id: document.id,
                  lines: lines
                    .filter((l) => l.quantity_delta !== 0)
                    .map((l) => ({
                      original_line_number: l.original_line_number,
                      quantity_delta: l.quantity_delta,
                      notes: l.notes || null,
                    })),
                  reason_code: reasonCode,
                  notes: generalNotes || null,
                },
                {
                  onSuccess: (correction) => {
                    toast.success(
                      t("corrections.created", {
                        number: correction.number,
                      }),
                    );
                    onClose();
                    navigate(`/warehouse/documents/${correction.id}`);
                  },
                  onError: (err: unknown) => {
                    // `err.message` on an axios error is "Request failed with
                    // status code 409" — the server's own sentence is in the
                    // response body, which is what extractApiError reads.
                    toast.error(
                      extractApiError(err, t("errors.correctionFailed")),
                    );
                  },
                },
              );
            }}
            disabled={
              !hasChanges ||
              offStepLine ||
              belowLimitLine ||
              createMutation.isPending
            }
          >
            {createMutation.isPending
              ? t("corrections.creating")
              : t("corrections.createButton", {
                  count: changedLines.length,
                })}
          </Button>
        </div>
      </div>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
