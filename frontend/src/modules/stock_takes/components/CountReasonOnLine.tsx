import { useTranslation } from "react-i18next";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import type { StockTakeDiscrepancyCode } from "../discrepancyCodes";

/**
 * Why the count found a difference, under the line of the adjustment it
 * posted. The line keeps the picked code, so each reader gets the reason in
 * their own language; the note typed beside it is the line's own note.
 */
export default function CountReasonOnLine({
  data,
}: {
  data: SlotDataMap["document_detail_line_extra"];
}) {
  const { t } = useTranslation("stock_takes");
  const code = data.line.metaData.stock_takes?.discrepancy_reason_code as
    StockTakeDiscrepancyCode | undefined;
  if (!code) return null;
  return (
    <p className="mt-1 text-xs text-on-secondary">
      {t("item.documentReason", {
        reason: t(`reasons.discrepancy.codes.${code}`),
      })}
    </p>
  );
}
