import { memo } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { QuantityInput } from "@/components/ui/QuantityInput";
import {
  DOCUMENT_HELD_CODES,
  gapCodes,
  PICK_SHORTAGE_CODES,
} from "@/modules/warehouse/discrepancyCodes";
import { ProductCode } from "@/modules/warehouse/components/ProductCode";
import { getDocumentLineStatusVariant } from "@/modules/warehouse/lineStatus";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityValue } from "@/utils/formatters";
import { typedDoneQuantity } from "@/modules/warehouse/hooks/useDocumentExecution";
import type {
  DocumentDiscrepancyCode,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import type { TFunction } from "i18next";

interface ExecutionLineCardProps {
  line: WarehouseDocument["lines"][number];
  documentStatus: string;
  currentDoneQuantity: number;
  /** A receipt can hold part of what it received back; a dispatch cannot. */
  isReceipt: boolean;
  requiresDiscrepancy: boolean;
  isActiveScanLine: boolean;
  lastScannedLineId: string | null;
  isReasonEditorOpen: boolean;
  executionLineStatus: "PENDING" | "DONE" | "PARTIAL" | "EXCEPTION";
  values: Record<string, string>;
  heldValues: Record<string, string>;
  codes: Record<string, DocumentDiscrepancyCode | "">;
  codeError?: string;
  reasons: Record<string, string>;
  onUpdateDoneQuantity: (lineId: string, qty: number) => void;
  onHeldChange: (lineId: string, qty: number) => void;
  onCodeChange: (lineId: string, code: DocumentDiscrepancyCode | "") => void;
  onReasonToggle: (lineId: string) => void;
  onReasonChange: (lineId: string, reason: string) => void;
  t: TFunction;
}

interface LineQuantityControlsProps extends Pick<
  ExecutionLineCardProps,
  | "line"
  | "currentDoneQuantity"
  | "isReceipt"
  | "requiresDiscrepancy"
  | "isActiveScanLine"
  | "isReasonEditorOpen"
  | "heldValues"
  | "codes"
  | "codeError"
  | "reasons"
  | "onUpdateDoneQuantity"
  | "onHeldChange"
  | "onCodeChange"
  | "onReasonToggle"
  | "onReasonChange"
  | "t"
> {
  expectedQuantity: number;
}

/**
 * What is quarantined, the quick buttons and the reason a line is short. Its
 * own component because the branches would push the card over the complexity
 * limit.
 */
function LineQuantityControls({
  line,
  currentDoneQuantity,
  expectedQuantity,
  isReceipt,
  requiresDiscrepancy,
  isActiveScanLine,
  isReasonEditorOpen,
  heldValues,
  codes,
  codeError,
  reasons,
  onUpdateDoneQuantity,
  onHeldChange,
  onCodeChange,
  onReasonToggle,
  onReasonChange,
  t,
}: LineQuantityControlsProps) {
  const heldQuantity = Number(heldValues[line.id] ?? "0") || 0;
  // A held quantity needs a reason even when the line is not short; with none
  // held, only a short line has something to explain.
  const showsCode = requiresDiscrepancy || heldQuantity > 0;
  // Only the reasons the direction can have: a supplier surplus or a count
  // variance does not describe a dispatch whose shelf held less than asked.
  const codeChoices =
    heldQuantity > 0
      ? DOCUMENT_HELD_CODES
      : isReceipt
        ? gapCodes(currentDoneQuantity > expectedQuantity)
        : PICK_SHORTAGE_CODES;

  return (
    <>
      {isReceipt && (
        <QuantityInput
          id={`held-quantity-${line.id}`}
          uomId={line.uom_id}
          inputMode="decimal"
          min={0}
          max={String(currentDoneQuantity)}
          label={t("warehouse:receive.heldQuantity")}
          value={heldValues[line.id] ?? "0"}
          onQuantityChange={(quantity) => {
            if (quantity !== null) onHeldChange(line.id, quantity);
          }}
        />
      )}

      {/* Equal columns would break "Fill to plan" in two on a phone in
          several languages, so each button keeps one line and wraps to the
          next row when it does not fit. */}
      <div className="flex flex-wrap gap-2 [&>button]:flex-auto [&>button]:whitespace-nowrap sm:[&>button]:w-full">
        <Button
          type="button"
          variant={isActiveScanLine ? "primary" : "outline"}
          size={isActiveScanLine ? "md" : "sm"}
          onClick={() => onUpdateDoneQuantity(line.id, currentDoneQuantity + 1)}
        >
          {t("warehouse:detail.quickIncrement")}
        </Button>
        <Button
          type="button"
          variant={isActiveScanLine ? "success" : "outline"}
          size={isActiveScanLine ? "md" : "sm"}
          onClick={() => onUpdateDoneQuantity(line.id, expectedQuantity)}
        >
          {t("warehouse:detail.quickFillRemaining")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onUpdateDoneQuantity(line.id, 0)}
        >
          {t("warehouse:detail.quickClear")}
        </Button>
      </div>

      {showsCode && (
        <>
          <NativeSelect
            id={`discrepancy-code-${line.id}`}
            label={t("warehouse:detail.discrepancyCodeLabel")}
            value={codes[line.id] ?? ""}
            error={codeError}
            onChange={(event) => {
              onCodeChange(
                line.id,
                event.target.value as DocumentDiscrepancyCode | "",
              );
            }}
          >
            <option value="">
              {t("warehouse:detail.discrepancyCodePlaceholder")}
            </option>
            {codeChoices.map((code) => (
              <option key={code} value={code}>
                {t(`detail.discrepancyCodes.${code}`)}
              </option>
            ))}
          </NativeSelect>
          <Button
            type="button"
            variant={isReasonEditorOpen ? "outline" : "ghost"}
            aria-expanded={isReasonEditorOpen}
            size="sm"
            className="self-start"
            onClick={() => onReasonToggle(line.id)}
          >
            {isReasonEditorOpen
              ? t("warehouse:detail.discrepancyReasonHide")
              : t("warehouse:detail.discrepancyReasonAdd")}
          </Button>
          {isReasonEditorOpen && (
            <Input
              id={`discrepancy-reason-${line.id}`}
              type="text"
              label={t("warehouse:detail.discrepancyReasonLabel")}
              placeholder={t("warehouse:detail.discrepancyReasonPlaceholder")}
              value={reasons[line.id] ?? ""}
              onChange={(event) => {
                onReasonChange(line.id, event.target.value);
              }}
            />
          )}
        </>
      )}
    </>
  );
}

/** Maps by line id, of which a card reads its own entry only. */
const BY_LINE = new Set<string>(["values", "heldValues", "codes", "reasons"]);

/**
 * Whether a card would print the same: another line's keystroke changes the
 * maps and the scan's mark, not what this line reads from them.
 */
function sameForThisLine(
  prev: ExecutionLineCardProps,
  next: ExecutionLineCardProps,
): boolean {
  const id = next.line.id;
  const read = (props: ExecutionLineCardProps, key: string): unknown => {
    if (key === "lastScannedLineId") return props.lastScannedLineId === id;
    const value = props[key as keyof ExecutionLineCardProps];
    return BY_LINE.has(key) ? (value as Record<string, string>)[id] : value;
  };
  return Object.keys(next).every((key) =>
    Object.is(read(prev, key), read(next, key)),
  );
}

const ExecutionLineCard = memo(function ExecutionLineCard({
  line,
  documentStatus: _documentStatus,
  currentDoneQuantity,
  isReceipt,
  requiresDiscrepancy,
  isActiveScanLine,
  lastScannedLineId,
  isReasonEditorOpen,
  executionLineStatus,
  values,
  heldValues,
  codes,
  codeError,
  reasons,
  onUpdateDoneQuantity,
  onHeldChange,
  onCodeChange,
  onReasonToggle,
  onReasonChange,
  t,
}: ExecutionLineCardProps) {
  const expectedQuantity = Number(line.expected_quantity ?? line.quantity);
  const remainingQuantity = Math.max(expectedQuantity - currentDoneQuantity, 0);
  // A hand-typed line has no unit. The no-unit sentence names the absence,
  // instead of leaving "5 ·" or "5 -" in the slot.
  const unit = unitLabel(t, line.uom?.symbol ?? "");

  return (
    <div
      data-testid={`document-line-card-${line.id}`}
      data-active-scan-target={isActiveScanLine ? "true" : "false"}
      className={
        isActiveScanLine
          ? "rounded-xl border border-primary-400 bg-primary-50/60 p-4 space-y-3 shadow-sm shadow-primary-100"
          : lastScannedLineId === line.id
            ? "rounded-xl border border-primary-300 bg-primary-50/40 p-4 space-y-3"
            : "rounded-xl border border-border bg-surface-card p-4 space-y-3"
      }
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge variant="outline">
              {t("warehouse:detail.lineCardNumber", {
                number: line.line_number,
              })}
            </Badge>
            <Badge variant={getDocumentLineStatusVariant(executionLineStatus)}>
              {t(`detail.lineStatuses.${executionLineStatus}`)}
            </Badge>
            {isActiveScanLine && (
              <Badge variant="default">
                {t("warehouse:detail.scanActiveLine")}
              </Badge>
            )}
          </div>
          <p className="text-sm font-medium text-on">{line.name ?? "—"}</p>
          <ProductCode code={line.product_code} />
          <p className="text-xs text-on-secondary">
            {unit
              ? t("warehouse:detail.executionMeta", {
                  expected: formatQuantityValue(expectedQuantity),
                  remaining: formatQuantityValue(remainingQuantity),
                  unit,
                })
              : t("warehouse:detail.executionMetaNoUnit", {
                  expected: formatQuantityValue(expectedQuantity),
                  remaining: formatQuantityValue(remainingQuantity),
                })}
          </p>
        </div>
        {lastScannedLineId === line.id && (
          <span className="inline-flex items-center rounded-full bg-primary-100 px-2 py-1 text-xs font-medium uppercase tracking-wide text-primary-800">
            {t("warehouse:detail.scanRecentlyScanned")}
          </span>
        )}
      </div>

      <QuantityInput
        id={`done-quantity-${line.id}`}
        uomId={line.uom_id}
        inputMode="decimal"
        // Zero is the field's resting state and what "Clear" puts back; the
        // unit's own floor would mark every line of a freshly confirmed
        // document invalid.
        min={0}
        max={String(expectedQuantity)}
        label={t("warehouse:detail.doneQuantityLabel")}
        value={typedDoneQuantity(values, line.id)}
        onQuantityChange={(quantity) => {
          if (quantity !== null) onUpdateDoneQuantity(line.id, quantity);
        }}
        // A dispatch or a move names an existing record, which may be an opened
        // package holding a fraction of a piece. A receipt brings new stock, so
        // its lines stay whole.
        allowOpenRemainder={!isReceipt}
      />

      <LineQuantityControls
        line={line}
        currentDoneQuantity={currentDoneQuantity}
        expectedQuantity={expectedQuantity}
        isReceipt={isReceipt}
        requiresDiscrepancy={requiresDiscrepancy}
        isActiveScanLine={isActiveScanLine}
        isReasonEditorOpen={isReasonEditorOpen}
        heldValues={heldValues}
        codes={codes}
        codeError={codeError}
        reasons={reasons}
        onUpdateDoneQuantity={onUpdateDoneQuantity}
        onHeldChange={onHeldChange}
        onCodeChange={onCodeChange}
        onReasonToggle={onReasonToggle}
        onReasonChange={onReasonChange}
        t={t}
      />
    </div>
  );
}, sameForThisLine);

export { ExecutionLineCard };
