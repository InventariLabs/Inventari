import type { OnHand } from "@/modules/shared/components/OnHandNote";
import type { DocumentMetaData, DraftLineView } from "@/lib/moduleRegistry";
import type { PartnerRole } from "@/hooks/partnerRoles";
import type { DocumentDiscrepancyCode } from "@/modules/warehouse/types";

/** A line of the receipt form while it is being typed — not the wire's `ReceiptLineSchema`. */
export interface ReceiptDraftLine {
  _key: string;
  item_id?: string;
  product_template_id?: string;
  name: string;
  brand?: string;
  barcode?: string;
  sku?: string;
  image_url?: string;
  quantity: number;
  uom_id?: string | null;
  batch_number: string;
  serial_number?: string;
  expiry_date: string;
  notes: string;
  unit_price?: string;
  tax_rate?: string;
  /** What a saved receipt draft holds back of the line, and why. The form
   *  shows it, can clear it, and sends it back with every save. */
  held?: {
    quantity: number;
    code: DocumentDiscrepancyCode;
    reason?: string;
  };
  /** Other modules' fields on the line, sent back with it on every save. */
  meta_data?: DocumentMetaData;
  /** What stock held of the picked row; shown under the line, never sent. */
  onHand?: OnHand;
  /** The source place the row was picked under ("" for none), never sent:
   *  a zone offers the shelves below it, so a record off the source is
   *  still in place while the source is the one it was picked under. */
  pickedUnder?: string;
  /** The blank row a new form opens with, until somebody works on it or asks
   *  for another row; never sent. */
  opening?: boolean;
}

/**
 * *meta* with one module's values put under its name: replaced, or removed
 * when there are none. Every other module's key is kept as it was.
 */
export function withModuleValues(
  meta: DocumentMetaData | null | undefined,
  module: string,
  values: Record<string, unknown> | null,
): DocumentMetaData {
  const { [module]: _replaced, ...others } = meta ?? {};
  return values && Object.keys(values).length > 0
    ? { ...others, [module]: values }
    : others;
}

/** What a new document sends: nothing at all when no module wrote anything. */
export function sentMetaData(
  meta: DocumentMetaData | null | undefined,
): DocumentMetaData | undefined {
  return meta && Object.keys(meta).length > 0 ? meta : undefined;
}

/**
 * Marks a line that names a product, by a scanned barcode or a code entered in
 * the Item box: its record was not chosen.
 */
export const SCANNED_PRODUCT_MARKER = "scanned_product";
/** Marks a line a summed undated shelf row added: it names no chosen batch. */
export const SUMMED_STOCK_MARKER = "merged_stock_row";
export type StockChoiceMarker =
  typeof SCANNED_PRODUCT_MARKER | typeof SUMMED_STOCK_MARKER;

/** Whether the line carries one of the warehouse's stock-choice markers. */
export function hasStockMarker(
  meta: DocumentMetaData | null | undefined,
  marker: StockChoiceMarker,
): boolean {
  return Boolean(meta?.warehouse?.[marker]);
}

/**
 * *meta* with the stock-choice markers set as *markers* says: a true marker
 * is written, a false or missing one is removed. Other warehouse fields and
 * other modules' fields stay as they are.
 */
export function withStockMarkers(
  meta: DocumentMetaData | null | undefined,
  markers: Partial<Record<StockChoiceMarker, boolean>>,
): DocumentMetaData | undefined {
  const warehouse = { ...((meta ?? {}).warehouse ?? {}) };
  for (const marker of [SCANNED_PRODUCT_MARKER, SUMMED_STOCK_MARKER] as const) {
    if (markers[marker]) warehouse[marker] = true;
    else delete warehouse[marker];
  }
  const { warehouse: _old, ...others } = meta ?? {};
  if (Object.keys(warehouse).length > 0) {
    return { ...others, warehouse };
  }
  return Object.keys(others).length > 0 ? others : undefined;
}

/** The line as other modules' slots see it. */
export function receiptLineView(line: ReceiptDraftLine): DraftLineView {
  return {
    key: line._key,
    itemId: line.item_id ?? null,
    productTemplateId: line.product_template_id ?? null,
    name: line.name,
    quantity: String(line.quantity),
    batchNumber: line.batch_number || null,
    metaData: line.meta_data ?? {},
  };
}

export interface QuickAddLineDraft {
  item_id?: string;
  /** The catalogue product a scanned code already names. */
  product_template_id?: string | null;
  /**
   * The line whose typed name opened this panel: the product made here takes
   * that line's place instead of adding another.
   */
  replaces?: string;
  name: string;
  brand: string;
  barcode: string;
  sku: string;
  image_url?: string;
  /**
   * Null while the quantity field is empty — the field reports null rather
   * than guessing a number, and submit refuses a line without one.
   */
  quantity: number | null;
  uom_id?: string | null;
  batch_number: string;
  serial_number?: string;
  expiry_date: string;
  notes: string;
}

export function createEmptyQuickAddLineDraft(): QuickAddLineDraft {
  return {
    item_id: undefined,
    name: "",
    brand: "",
    barcode: "",
    sku: "",
    image_url: undefined,
    quantity: 1,
    uom_id: null,
    batch_number: "",
    serial_number: "",
    expiry_date: "",
    notes: "",
  };
}

/** What the line editor shows under a row's name, quantity and price fields. */
export type LineFieldErrors = Record<
  string,
  { name?: string; quantity?: string; unit_price?: string }
>;

/** The partner picker's role, reading the document type when the caller has none. */
export function partnerFieldRole(
  partnerRole: PartnerRole | null | undefined,
  docType: string,
): PartnerRole | null {
  return partnerRole === undefined
    ? docType === "OUT"
      ? "customer"
      : "supplier"
    : partnerRole;
}

/**
 * The i18n key for the required-partner error in the field's role. The
 * workspace validation names the generic key; the field and its submit toast
 * each name the role the reader sees.
 */
export function partnerRequiredErrorKey(
  partnerRole: PartnerRole | null | undefined,
  docType: string,
): string {
  const role = partnerFieldRole(partnerRole, docType);
  if (role === "customer") return "errors.customerRequired";
  if (role === "supplier") return "errors.supplierRequired";
  return "errors.partnerRequired";
}

/**
 * The form's errors regrouped per line, keyed by the line's stable `_key`.
 * "Needs a product" and "needs a stock record" both surface on the name
 * field, the record taking precedence. Client errors are i18n keys
 * (`errors.*`) and are translated; a 422 carries the server's own sentence,
 * which passes through as it is.
 */
export function lineFieldErrors(
  errors: Record<string, string>,
  lines: ReceiptDraftLine[],
  t: (key: string) => string,
): LineFieldErrors {
  const render = (msg: string) => (msg.startsWith("errors.") ? t(msg) : msg);
  const byLine: LineFieldErrors = {};
  for (const line of lines) {
    const at = (field: string) => errors[`line.${line._key}.${field}`];
    const shown = Object.entries({
      name: at("item_id") ?? at("name"),
      quantity: at("quantity"),
      unit_price: at("unit_price"),
    }).flatMap(([field, msg]) => (msg ? [[field, render(msg)]] : []));
    if (shown.length) byLine[line._key] = Object.fromEntries(shown);
  }
  return byLine;
}
