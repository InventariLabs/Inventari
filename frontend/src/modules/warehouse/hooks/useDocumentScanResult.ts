import { useCallback } from "react";
import type { TFunction } from "i18next";
import { scanSubjectKind } from "@/lib/scan/scanSubject";
import type { ExecutionLine } from "./useDocumentExecution";
import type { LabelScanView } from "@/types";

/** Whether a line holds the recognized product: by what it points at and any
 * code the product has now, not only the line's snapshot barcode. */
function lineHoldsScannedProduct(
  line: ExecutionLine,
  result: LabelScanView,
): boolean {
  const itemIds = new Set(
    [
      result.item?.id,
      ...(result.stock_summary?.items ?? []).map((i) => i.id),
    ].filter(Boolean),
  );
  if (line.item_id && itemIds.has(line.item_id)) return true;
  const templateId =
    result.item?.template_id ?? result.stock_summary?.template?.id;
  if (line.product_template_id && line.product_template_id === templateId) {
    return true;
  }
  const lineCode = line.barcode?.trim().toLowerCase();
  const productCodes = [
    result.item?.barcode,
    result.item?.template?.barcode,
    ...(result.item?.template?.extra_barcodes ?? []),
  ].map((code) => code?.trim().toLowerCase());
  return !!lineCode && productCodes.includes(lineCode);
}

/** Applies a recognized scan to the line holding its product. Says when the
 * product is not on the document; false for a code that is no product. */
export function useDocumentScanResult(
  lines: ExecutionLine[],
  applyScanToLine: (
    line: ExecutionLine | undefined,
    notFound: string,
  ) => boolean,
  t: TFunction,
) {
  return useCallback(
    (result: LabelScanView): boolean => {
      if (scanSubjectKind(result) !== "product") return false;
      const name =
        result.item?.name ?? result.stock_summary?.template?.name ?? "";
      applyScanToLine(
        lines.find((line) => lineHoldsScannedProduct(line, result)),
        t("warehouse:detail.scanNotOnDocument", { name }),
      );
      return true;
    },
    [lines, applyScanToLine, t],
  );
}
