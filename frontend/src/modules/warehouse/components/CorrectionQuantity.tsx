import { useTranslation } from "react-i18next";
import { unitLabel } from "@/lib/i18nHelpers";
import { correctionStockSign } from "@/modules/warehouse/types";
import type { WarehouseDocument } from "@/modules/warehouse/types";

/**
 * What a correction line does to the stock. A line is a signed difference on
 * the document it corrects, and that document decides the direction: less
 * issued puts goods back. The summary above the lines counts stock, so the line
 * shows the same sign.
 */
function onStock(document: WarehouseDocument, difference: number): number {
  return correctionStockSign(document.corrects_document_type) * difference;
}

export function CorrectionQuantity({
  document,
  difference,
  formatQuantity,
}: {
  document: WarehouseDocument;
  /** As the correction states it, before the stock direction is applied. */
  difference: number;
  formatQuantity: (value: number) => string;
}) {
  const quantity = onStock(document, difference);
  return (
    <span className={quantity >= 0 ? "text-accent-600" : "text-red-600"}>
      {quantity >= 0 ? "+" : ""}
      {formatQuantity(quantity)}
    </span>
  );
}

/** The same direction in plain words. */
export function CorrectionDirection({
  document,
  difference,
}: {
  document: WarehouseDocument;
  difference: number;
}) {
  const { t } = useTranslation("warehouse");
  const quantity = onStock(document, difference);
  if (quantity === 0) return null;
  return (
    <span className="font-sans text-xs text-on-secondary">
      {quantity > 0
        ? t("detail.correctionAddsToStock")
        : t("detail.correctionTakesFromStock")}
    </span>
  );
}

/**
 * What completed corrections changed on an original line, signed and in the
 * line's unit: "Change: −45 pcs.".
 */
export function OriginalLineChange({
  delta,
  uomSymbol,
  formatQuantity,
}: {
  delta: number;
  uomSymbol: string | null | undefined;
  formatQuantity: (value: number) => string;
}) {
  const { t } = useTranslation("warehouse");
  if (delta === 0) return null;
  const unit = unitLabel(t, uomSymbol, delta);
  const amount = `${delta > 0 ? "+" : ""}${formatQuantity(delta)}`;
  return (
    <span className="font-sans text-xs text-on-secondary">
      {t("detail.correctedChange", {
        change: unit ? `${amount} ${unit}` : amount,
      })}
    </span>
  );
}
