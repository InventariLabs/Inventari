import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import type { StockTakeCount } from "@/modules/stock_takes/types/stock-takes";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SCANNER_KEEP_ATTRIBUTE } from "@/hooks/useScannerInput";
import { cn } from "@/lib/utils";
import { formatQuantityLocale } from "@/utils/formatters";
import { ReasonCodeField } from "@/modules/shared/components/ReasonCodeField";
import {
  blindUnitDescription,
  countFieldProps,
  isMalformedCount,
} from "@/modules/stock_takes/countField";
import {
  DISCREPANCY_REASON_CODES,
  DISCREPANCY_REASON_KEYS,
  type StockTakeDiscrepancyCode,
} from "@/modules/stock_takes/discrepancyCodes";

/* A counted line's parts, shared by the card (from `md`) and the phone row. */

const malformedIdOf = (itemId: string) => `${itemId}-count-malformed`;
const saveErrorIdOf = (itemId: string) => `${itemId}-count-save-error`;

interface CountStepperProps {
  itemId: string;
  productName: string;
  unit: string;
  /** What the box holds, as typed — see `useCountingDrafts`. */
  counted: string;
  blindMode: boolean;
  saveError?: string | null;
  fieldClassName: string;
  placeholder?: string;
  /** The buttons leave the focus in the box, so a phone's keyboard stays. */
  keepsFocus?: boolean;
  onQuantityChange: (itemId: string, text: string) => void;
  onQuantityStep: (itemId: string, delta: number) => void;
  onEnter: () => void;
  onBlur: () => void;
}

/** Minus, the box and plus. */
export function CountStepper({
  itemId,
  productName,
  unit,
  counted,
  blindMode,
  saveError,
  fieldClassName,
  placeholder,
  keepsFocus = false,
  onQuantityChange,
  onQuantityStep,
  onEnter,
  onBlur,
}: CountStepperProps) {
  const { t } = useTranslation(["stock_takes"]);
  const unitId = `${itemId}-count-unit`;
  const holdFocus = keepsFocus
    ? (event: React.MouseEvent) => event.preventDefault()
    : undefined;
  return (
    <>
      <Button
        size="icon"
        variant="outline"
        className="shrink-0"
        onMouseDown={holdFocus}
        onClick={() => onQuantityStep(itemId, -1)}
        aria-label={
          unit
            ? t("item.decreaseCountInUnit", { unit, name: productName })
            : t("item.decreaseCount", { name: productName })
        }
      >
        <Minus size={18} />
      </Button>
      {/* Text, not number: a number field reports "2." as empty and rewrites
      over the dot. `countingQuantity` parses it; the unit's step decides
      what may be saved. */}
      <Input
        wrapperClassName={fieldClassName}
        type="text"
        inputMode="decimal"
        value={counted}
        placeholder={placeholder}
        onChange={(e) => onQuantityChange(itemId, e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onEnter();
        }}
        onBlur={onBlur}
        // A scan into this box is the next product, not a quantity: the box keeps its
        // value.
        {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
        className="h-control text-center"
        aria-label={t("item.countFor", { name: productName })}
        {...countFieldProps(
          counted,
          malformedIdOf(itemId),
          blindUnitDescription(blindMode, unit, unitId),
          saveError,
          saveErrorIdOf(itemId),
        )}
      />
      {/* A blind count has no figures, so the box shows the unit (else "1"
      of coffee saves one gram), beside it: a narrow field has no room
      for a suffix. */}
      {blindMode && unit && (
        <span id={unitId} className="shrink-0 text-sm text-on-secondary">
          {unit}
        </span>
      )}
      <Button
        size="icon"
        variant="outline"
        className="shrink-0"
        onMouseDown={holdFocus}
        onClick={() => onQuantityStep(itemId, 1)}
        aria-label={
          unit
            ? t("item.increaseCountInUnit", { unit, name: productName })
            : t("item.increaseCount", { name: productName })
        }
      >
        <Plus size={18} />
      </Button>
    </>
  );
}

/** Why the box cannot be saved, and why its last save was refused. */
export function CountMessages({
  itemId,
  counted,
  saveError,
}: {
  itemId: string;
  counted: string;
  saveError?: string | null;
}) {
  const { t } = useTranslation(["stock_takes"]);
  const messages = [
    isMalformedCount(counted) && {
      id: malformedIdOf(itemId),
      text: t("item.countMalformed"),
    },
    saveError && { id: saveErrorIdOf(itemId), text: saveError },
  ].filter((message) => !!message);
  return messages.map(({ id, text }) => (
    <p
      key={id}
      id={id}
      role="alert"
      className="mt-2 text-xs font-medium text-red-600"
    >
      {text}
    </p>
  ));
}

/** Both people's numbers, not an average: agreement makes a correction believable. */
export function CountPasses({
  counts,
  className,
}: {
  counts: StockTakeCount[];
  className?: string;
}) {
  const { t } = useTranslation(["stock_takes"]);
  if (counts.length < 2) return null;
  return (
    <p className={cn("mt-2 text-xs text-on-secondary tabular-nums", className)}>
      {counts
        .map((pass) =>
          t("item.countedPass", {
            sequence: pass.sequence,
            quantity: formatQuantityLocale(pass.quantity),
            name: pass.counted_by_name ?? t("item.someone"),
          }),
        )
        .join(" · ")}
    </p>
  );
}

/** Why the counted number differs: a code and a note of its own. */
export function CountReasonField({
  itemId,
  reasonCode,
  reasonNote,
  showErrors,
  required,
  onReasonChange,
}: {
  itemId: string;
  reasonCode: StockTakeDiscrepancyCode | "";
  reasonNote: string;
  showErrors: boolean;
  required: boolean;
  onReasonChange: (
    itemId: string,
    reason: { code: StockTakeDiscrepancyCode | ""; note: string },
  ) => void;
}) {
  const { t } = useTranslation(["stock_takes"]);
  return (
    <ReasonCodeField
      testId="discrepancy-reason"
      label={t("reasons.discrepancy.label")}
      codes={DISCREPANCY_REASON_CODES}
      labelFor={(code) => t(DISCREPANCY_REASON_KEYS[code])}
      code={reasonCode}
      onCodeChange={(code) =>
        onReasonChange(itemId, { code, note: reasonNote })
      }
      note={reasonNote}
      onNoteChange={(value) =>
        onReasonChange(itemId, { code: reasonCode, note: value })
      }
      showErrors={showErrors}
      required={required}
    />
  );
}
