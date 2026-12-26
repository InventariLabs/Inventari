import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import {
  SCANNER_INPUT_ATTRIBUTE,
  SCANNER_KEEP_ATTRIBUTE,
} from "@/hooks/useScannerInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { unitLabel } from "@/lib/i18nHelpers";
import { DOCUMENT_HELD_CODES } from "@/modules/warehouse/discrepancyCodes";
import type { refusedFields } from "@/modules/warehouse/hooks/useRowRefusals";
import {
  typedAmount,
  type ReceiveDraftLine,
  type RowPatch,
} from "./receiveDraft";

interface Props {
  line: ReceiveDraftLine;
  canWrite: boolean;
  /** The server's refusal of the held quantity, as the field wears it. */
  refused: ReturnType<typeof refusedFields>["heldQuantity"];
  onUpdate: (key: string, patch: RowPatch) => void;
}

/**
 * How much of what arrived is damaged or waiting for a quality decision, and
 * which of the two it is. That quantity goes to quarantine, but the order
 * counts it as delivered; the rest of the count is ordinary stock. Counting 20
 * and holding 2 is one row, not a row of 18 and a row of 2 for the same goods.
 */
export function ReceiveLineHeld({ line, canWrite, refused, onUpdate }: Props) {
  const { t } = useTranslation("warehouse");
  const tooMany = typedAmount(line.heldQuantity) > typedAmount(line.quantity);
  const hintId = useId();

  return (
    <div className="flex flex-wrap items-start gap-3">
      <Input
        type="text"
        inputMode="decimal"
        label={t("receive.heldQuantity")}
        aria-label={t("receive.heldQuantityLabel", { product: line.name })}
        aria-describedby={hintId}
        aria-invalid={tooMany || Boolean(refused.error) || undefined}
        {...refused}
        value={line.heldQuantity}
        disabled={!canWrite}
        onChange={(event) =>
          onUpdate(line.key, { heldQuantity: event.target.value })
        }
        wrapperClassName="w-56"
        className="text-right tabular-nums"
        suffix={unitLabel(t, line.uomSymbol)}
        {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
      />
      <NativeSelect
        label={t("receive.heldWhy")}
        value={line.heldCode}
        disabled={!canWrite}
        onChange={(event) =>
          onUpdate(line.key, {
            heldCode: event.target.value as ReceiveDraftLine["heldCode"],
          })
        }
        wrapperClassName="w-56"
        {...{ [SCANNER_INPUT_ATTRIBUTE]: "" }}
      >
        {DOCUMENT_HELD_CODES.map((code) => (
          <option key={code} value={code}>
            {t(`detail.discrepancyCodes.${code}`)}
          </option>
        ))}
      </NativeSelect>
      {/* Under both fields, not under the quantity: in that column it ran to
          several short lines. */}
      <p id={hintId} className="w-full text-xs text-on-muted">
        {t("receive.heldHint")}
      </p>
    </div>
  );
}
