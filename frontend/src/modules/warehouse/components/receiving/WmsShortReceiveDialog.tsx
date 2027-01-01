import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Sheet, SheetActions, SheetBody } from "@/components/ui/Sheet";
import { QuantityInput } from "@/components/ui/QuantityInput";
import {
  DOCUMENT_HELD_CODES,
  gapCodes,
} from "@/modules/warehouse/discrepancyCodes";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import ReceiveReasonFields from "./ReceiveReasonFields";

/**
 * A typed held quantity must be a number at or above zero; "all of it" needs
 * none.
 */
function isValidHeldAnswer(heldAll: boolean, held: number): boolean {
  return heldAll || (Number.isFinite(held) && held >= 0);
}

/** The count somebody already set, else the scans. */
function startingTotal(initial: number | undefined, scanned: number): number {
  return initial ?? scanned;
}

interface Props {
  line: WmsReceiveLine;
  /**
   * The total to start from when somebody has already counted it, in place of
   * the quantity the scans recorded.
   */
  initialQuantity?: number;
  isLoading: boolean;
  /** Shown inside this dialog, as the active view behind would hide it. */
  serverError?: string | null;
  onConfirm: (
    lineId: string,
    receivedQty: number,
    code: string,
    reason?: string,
    replaceScans?: boolean,
    heldQty?: number,
  ) => void;
  onCancel: () => void;
  /**
   * Out of sight while another question sits on the same layer. The sheet stays
   * mounted, so what was typed in it is still there when it returns.
   */
  hidden?: boolean;
}

/**
 * Whether the count needs a reason. One that lands exactly on the expected figure
 * needs none, and the backend stores NULL for it. Everything else says why: a
 * zero is the shortage itself, and a held quantity is a reason of its own. A
 * figure somebody typed on the start card is a count, not a promise, so raising
 * it leaves no surplus to explain.
 */
function asksWhy(answer: {
  entered: boolean;
  isExact: boolean;
  isOver: boolean;
  holds: boolean;
  typedCount: boolean;
}): boolean {
  if (!answer.entered) return false;
  if (answer.holds) return true;
  return !answer.isExact && !(answer.typedCount && answer.isOver);
}

export default function WmsShortReceiveDialog({
  line,
  initialQuantity,
  isLoading,
  serverError,
  onConfirm,
  onCancel,
  hidden,
}: Props) {
  const { t } = useTranslation("warehouse");
  // The line's final total, prefilled with what the scans recorded: a worker
  // who scanned 7 of 10 corrects the 7 instead of guessing whether the window
  // wants 7, 3 or 10.
  const scanned = Number(line.received_quantity ?? 0);
  const expected = Number(line.expected_quantity ?? 0);
  const remaining = Math.max(expected - scanned, 0);
  const [quantity, setQuantity] = useState(
    String(startingTotal(initialQuantity, scanned)),
  );
  // How much of the counted total is received but not usable. With zero, the
  // code explains why the rest never arrived.
  const [held, setHeld] = useState(String(line.held_quantity ?? 0));
  // "All of it" follows the count, so a whole damaged delivery is not typed
  // twice.
  const [heldAll, setHeldAll] = useState(false);
  // null until somebody picks: the default reason follows the side of the
  // expected figure the typed quantity falls on, and a deliberate choice is not
  // overwritten.
  const [code, setCode] = useState<string | null>(
    line.discrepancy_code ?? null,
  );
  // A total under the scans is allowed only when it says it replaces them: the
  // record must not quietly lose goods somebody already handled.
  const [replaceScans, setReplaceScans] = useState(false);
  const [note, setNote] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const unitSymbol = line.uom_symbol;

  const qty = Number(quantity);
  const typedHeld = Number(held);
  const heldValue = heldAll ? quantity : held;
  const heldQty = Number(heldValue);
  const holds = Number.isFinite(heldQty) && heldQty > 0;
  const isExact = Number.isFinite(qty) && qty === expected;
  const isOver = Number.isFinite(qty) && qty > expected;
  // Held goods say why they are not usable; a count with none held explains the
  // gap instead: short below the expectation, surplus above it.
  const defaultCode = holds ? "DAMAGE" : isOver ? "SURPLUS" : "SHORTAGE";
  const codeChoices = holds ? DOCUMENT_HELD_CODES : gapCodes(isOver);
  // A choice the narrowed list no longer offers gives way to the default: the
  // field cannot show it, so sending it would send a reason nobody sees.
  const effectiveCode =
    code !== null && codeChoices.some((c) => c === code) ? code : defaultCode;
  // An empty box parses as 0, and 0 is an answer of its own (nothing arrived),
  // so emptiness is what marks a field unanswered.
  const entered = quantity.trim() !== "" && Number.isFinite(qty);
  const isBelowScanned = entered && qty < scanned;
  const showsDiscrepancy = asksWhy({
    entered,
    isExact,
    isOver,
    holds,
    typedCount: line.expected_is_count,
  });
  const errorToShow = validationError ?? serverError;

  const confirm = () => {
    if (!entered || qty < 0) {
      setValidationError(t("receiving.short.qtyRequired"));
      return;
    }
    if (!isValidHeldAnswer(heldAll, typedHeld)) {
      setValidationError(t("detail.heldQuantityAboveReceived"));
      return;
    }
    if (heldQty > qty) {
      setValidationError(t("detail.heldQuantityAboveReceived"));
      return;
    }
    if (isBelowScanned && !replaceScans) {
      setValidationError(t("receiving.short.belowScanned"));
      return;
    }
    // "Other" names nothing on its own, so the note carries the reason, and the
    // session is the only place it can still be asked.
    if (showsDiscrepancy && effectiveCode === "OTHER" && note.trim() === "") {
      setValidationError(t("receiving.short.noteRequired"));
      return;
    }
    onConfirm(
      line.id,
      qty,
      showsDiscrepancy ? effectiveCode : "",
      showsDiscrepancy ? note.trim() || undefined : undefined,
      isBelowScanned ? replaceScans : false,
      holds ? heldQty : 0,
    );
  };

  return (
    <Sheet
      open={!hidden}
      onClose={onCancel}
      dismissible={!isLoading}
      zIndex="modal-nested"
      maxWidth="md"
      aria-label={t("receiving.short.title")}
    >
      <SheetBody className="p-5">
        <h3 className="text-base font-semibold text-on">
          {t("receiving.short.title")}
        </h3>
        <p className="mt-1 text-sm text-on-secondary">
          {line.product_name} —{" "}
          {t("receiving.short.expected", {
            expected: formatQuantityLocalized(t, expected, unitSymbol),
            scanned: formatQuantityLocalized(t, scanned, unitSymbol),
            remaining: formatQuantityLocalized(t, remaining, unitSymbol),
          })}
        </p>

        {errorToShow && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800/50 dark:bg-red-950/20 dark:text-red-300"
          >
            {errorToShow}
          </p>
        )}

        <div className="mt-4 space-y-3">
          <QuantityInput
            label={t("receiving.short.receivedQty")}
            suffix={unitLabel(t, unitSymbol)}
            uomSymbol={unitSymbol}
            min={0}
            data-testid="short-receive-qty"
            value={quantity}
            onChange={(e) => {
              setQuantity(e.target.value);
              setValidationError(null);
            }}
            autoFocus
          />
          {isBelowScanned && (
            <Checkbox
              id="short-receive-replace-scans"
              checked={replaceScans}
              onChange={(e) => {
                setReplaceScans(e.target.checked);
                setValidationError(null);
              }}
              label={t("receiving.short.replacesScans")}
            />
          )}
          <div>
            <QuantityInput
              label={t("receive.heldQuantity")}
              suffix={unitLabel(t, unitSymbol)}
              uomSymbol={unitSymbol}
              min={0}
              data-testid="short-receive-held"
              aria-describedby="short-receive-held-hint"
              disabled={heldAll}
              value={heldValue}
              onChange={(e) => {
                setHeld(e.target.value);
                setValidationError(null);
              }}
            />
            <p
              id="short-receive-held-hint"
              className="mt-1 text-xs text-on-muted"
            >
              {t("receiving.short.heldHint")}
            </p>
            <div className="mt-2">
              <Checkbox
                id="short-receive-held-all"
                checked={heldAll}
                onChange={(e) => {
                  setHeldAll(e.target.checked);
                  setValidationError(null);
                }}
                label={t("receiving.short.allHeld")}
              />
            </div>
          </div>
          {showsDiscrepancy && (
            <ReceiveReasonFields
              label={
                holds ? t("receive.heldWhy") : t("receiving.short.discrepancy")
              }
              choices={codeChoices}
              code={effectiveCode}
              holds={holds}
              note={note}
              onCodeChange={setCode}
              onNoteChange={(next) => {
                setNote(next);
                setValidationError(null);
              }}
            />
          )}
        </div>

        {/* No Skip here: skipping a line is the row's own action. */}
        <SheetActions className="mt-3.5 md:mt-5">
          <Button variant="ghost" onClick={onCancel} disabled={isLoading}>
            {t("common:form.cancel")}
          </Button>
          <Button onClick={confirm} disabled={isLoading} className="gap-1">
            {isLoading && <Loader2 size={14} className="animate-spin" />}
            {t("receiving.short.confirm")}
          </Button>
        </SheetActions>
      </SheetBody>
    </Sheet>
  );
}
