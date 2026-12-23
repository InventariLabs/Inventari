import type { FieldDefinition, LabelScanView } from "@/types";

/** What a supplier's code says about the pack besides its product. */
export interface ScannedBatch {
  /** The expiry, or the best-before where the code has no expiry. */
  expiryDate: string;
  lotName: string;
  /** The code does not show where its lot ends, so the lot was not read. */
  lotUnclear: boolean;
}

/** The batch a scan's answer states; undefined when its code states none. */
export function scannedBatchOf(
  scan: LabelScanView | null,
): ScannedBatch | undefined {
  if (!scan?.expiry_date && !scan?.lot_name && !scan?.lot_unclear)
    return undefined;
  return {
    expiryDate: scan.expiry_date ?? "",
    lotName: scan.lot_name ?? "",
    lotUnclear: scan.lot_unclear ?? false,
  };
}

/**
 * A product read again by its label code, with what the scanned code said: the
 * second lookup asks for the product alone and answers no lot or date.
 */
export function withBatchOf(
  scanned: LabelScanView | null,
  reread: LabelScanView,
): LabelScanView {
  return {
    ...reread,
    expiry_date: scanned?.expiry_date,
    lot_name: scanned?.lot_name,
    lot_unclear: scanned?.lot_unclear,
  };
}

/** The form's fields a scan fills in, emptied where the code states nothing. */
export function batchFields(
  batch: ScannedBatch | undefined,
  expiryOtherwise = "",
) {
  return {
    expiry_date: batch?.expiryDate || expiryOtherwise,
    lot_name: batch?.lotName ?? "",
  };
}

const LOT_FIELD: FieldDefinition = {
  key: "lot_name",
  label: "items:fields.lot_name",
  type: "text",
  required: false,
  visible: true,
  is_custom: false,
  is_system: true,
};

/**
 * The form's fields after a scan. A date the code states is shown whatever
 * the category or the location hides, because a hidden field is not saved;
 * the lot has a field only when the code has one.
 */
export function withBatchFields(
  definitions: FieldDefinition[],
  batch: ScannedBatch | undefined,
): FieldDefinition[] {
  if (!batch) return definitions;
  const shown = definitions.map((field) =>
    field.key === "expiry_date" && batch.expiryDate
      ? { ...field, visible: true }
      : field,
  );
  if (!batch.lotName && !batch.lotUnclear) return shown;
  const lot = batch.lotUnclear
    ? { ...LOT_FIELD, helpKey: "items:fields.lotUnclearHint" }
    : LOT_FIELD;
  const after = shown.findIndex((field) => field.key === "expiry_date") + 1;
  return [...shown.slice(0, after), lot, ...shown.slice(after)];
}

/** Whether a scan's answer is a product, or a blank label for one, that the
 * open form can take. */
export function isForTheForm(scan: LabelScanView): boolean {
  if (scan.action === "show_stock_actions") return true;
  return scan.action === "show_quick_add" && scan.context_tag !== "equipment";
}

const isBlankLabel = (scan: LabelScanView) =>
  scan.message_key === "scan:result.labelReady";

/** Whether the next scan is another pack of the product being typed. A blank
 * label says nothing about the product, so another one keeps what was typed. */
export function continuesTheForm(
  open: LabelScanView | null,
  next: LabelScanView,
): boolean {
  if (!open) return false;
  return (
    open.label_code === next.label_code ||
    (isBlankLabel(open) && isBlankLabel(next))
  );
}
