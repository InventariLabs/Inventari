import { CUSTOMER_ROLE_TYPES, SUPPLIER_ROLE_TYPES } from "@/hooks/partnerRoles";
import type { PartnerType } from "@/types";
import type { components } from "@/types/api-generated";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { OpenPurchaseOrderLine } from "@/hooks/useOpenPurchaseOrders";
import type { DocumentMetaData, DraftLineView } from "@/lib/moduleRegistry";
import { sentMetaData } from "@/modules/warehouse/components/documentFormShared";
import type { DocumentCreate, DocumentType } from "@/modules/warehouse/types";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import { newUuid } from "@/module-sdk";

export type ImportedLine = components["schemas"]["DocumentImportLineResponse"];

/** Where the goods on the sheet come from. */
export type ReceiveSource = "supplier" | "return" | "internal";

/** Why arrived goods are held back; the server accepts these two. */
export type HeldCode = "DAMAGE" | "QUALITY_HOLD";

/**
 * The document each source writes: a delivery and a customer's return both come
 * in on a receipt, while goods found or made on site are an internal receipt,
 * which names no outside partner.
 */
export const RECEIVE_SOURCE_TYPE: Record<ReceiveSource, DocumentType> = {
  supplier: "IN",
  return: "IN",
  internal: "INTERNAL_IN",
};

/**
 * One row of the receive screen while it is being filled in, not the wire's
 * `DocumentLineCreate`. ``ordered`` is what the supplier's order still owes and
 * is display only, null without an order; ``quantity`` is what arrived and is
 * what the posting sends.
 */
export interface ReceiveDraftLine {
  key: string;
  itemId: string | null;
  productTemplateId: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  /**
   * ``barcode`` is what a pasted sheet wrote, which no product card need carry.
   */
  barcodeFromSheet?: boolean;
  uomId: string | null;
  uomSymbol: string | null;
  ordered: string | null;
  quantity: string;
  targetLocationId: string | null;
  batchNumber: string;
  expiryDate: string;
  /** The date turned down when the lot was on record with another one. */
  rejectedExpiryDate?: string;
  /**
   * Added under a row for another lot of the same goods, so its lot and date
   * start open.
   */
  anotherLot?: boolean;
  /**
   * A code carried a lot that could not be read off it: the person types it
   * from the pack.
   */
  lotUnclear?: boolean;
  /**
   * A carton's code set this row's count: a repeat scan leaves the count the
   * person typed.
   */
  cartonApplied?: boolean;
  /** As the API writes it: `UnitPriceInput` has read what was typed. */
  unitPrice: string;
  taxRate: string;
  sourcePoLineId: string | null;
  /**
   * What the row said for itself before an order was laid over it. Its goods
   * were taken in from the delivery, so the row outlives the order.
   */
  beforeOrder?: Pick<ReceiveDraftLine, "unitPrice" | "taxRate">;
  /**
   * The catalogue product an order line typed by hand arrives as, named by the
   * person receiving it. Null on every other row.
   */
  chosenProductName: string | null;
  /**
   * How much of ``quantity`` arrived damaged or waiting for a quality decision,
   * as typed; empty means none. It is kept out of available stock, and
   * ``heldCode`` says why.
   */
  heldQuantity: string;
  heldCode: HeldCode;
  /** Other modules' fields on the line, under each module's name. */
  metaData?: DocumentMetaData;
}

/**
 * The fields to set, or how to work them out from the row as it stands when the
 * change lands.
 */
export type RowPatch =
  | Partial<ReceiveDraftLine>
  | ((row: ReceiveDraftLine) => Partial<ReceiveDraftLine>);

/** The line as other modules' slots see it. */
export function draftLineView(line: ReceiveDraftLine): DraftLineView {
  return {
    key: line.key,
    itemId: line.itemId,
    productTemplateId: line.productTemplateId,
    name: line.name,
    quantity: typedDecimal(line.quantity),
    batchNumber: line.batchNumber || null,
    metaData: line.metaData ?? {},
  };
}

function emptyLine(name: string): ReceiveDraftLine {
  return {
    key: newUuid(),
    itemId: null,
    productTemplateId: null,
    name,
    sku: null,
    barcode: null,
    uomId: null,
    uomSymbol: null,
    ordered: null,
    quantity: "1",
    targetLocationId: null,
    batchNumber: "",
    expiryDate: "",
    unitPrice: "",
    taxRate: "",
    sourcePoLineId: null,
    chosenProductName: null,
    heldQuantity: "",
    heldCode: "DAMAGE",
  };
}

export function lineFromProduct(
  product: ProductSearchResult,
): ReceiveDraftLine {
  // The wire's symbol, not a translated one: this line is a payload, not a
  // sentence.
  const uom = product.uom_symbol ?? null;
  return {
    ...emptyLine(product.name),
    itemId: product.item_id ?? null,
    productTemplateId: product.product_template_id ?? null,
    sku: product.sku ?? null,
    barcode: product.barcode ?? null,
    uomId: product.uom_id ?? null,
    uomSymbol: uom,
  };
}

/** Pre-filled with what the order still owes. */
export function lineFromOrderLine(
  open: OpenPurchaseOrderLine,
): ReceiveDraftLine {
  return {
    ...emptyLine(open.name),
    productTemplateId: open.productTemplateId,
    uomId: open.uomId,
    uomSymbol: open.uomSymbol,
    ordered: open.outstanding,
    // The boxes are text boxes: they open in the reader's own writing, which
    // `typedDecimal` reads back. The price box writes its own.
    quantity: decimalForInput(open.outstanding),
    unitPrice: open.unitPrice ?? "",
    taxRate: decimalForInput(open.taxRate),
    sourcePoLineId: open.poLineId,
  };
}

function lineFromImport(imported: ImportedLine): ReceiveDraftLine {
  return {
    ...emptyLine(imported.name ?? ""),
    itemId: imported.item_id ?? null,
    productTemplateId: imported.product_template_id ?? null,
    barcode: imported.barcode ?? null,
    barcodeFromSheet: true,
    quantity: decimalForInput(String(Number(imported.quantity) || 0)),
    uomId: imported.uom_id ?? null,
    batchNumber: imported.batch_number ?? "",
    expiryDate: imported.expiry_date ?? "",
    unitPrice: imported.unit_price ?? "",
    taxRate: decimalForInput(imported.tax_rate),
  };
}

function isRowOf(
  line: ReceiveDraftLine,
  product: ProductSearchResult,
): boolean {
  const template = product.product_template_id ?? null;
  const item = product.item_id ?? null;
  return (
    (template !== null && line.productTemplateId === template) ||
    (item !== null && line.itemId === item)
  );
}

export function lineForProduct(
  lines: ReceiveDraftLine[],
  product: ProductSearchResult,
): ReceiveDraftLine | undefined {
  return lines.find((line) => isRowOf(line, product));
}

/** The lot and date a scanned code names; either may be empty. */
export interface ScannedLot {
  batchNumber: string;
  expiryDate: string;
  /** The code carried a lot that could not be read off it. */
  unclear?: boolean;
  /** The lot is already on record for the product, so its own date applies. */
  lotKnown?: boolean;
  /** A carton's code: how many it holds is for the person to type. */
  countUnknown?: boolean;
}

/** The row holding exactly this lot, else one with nothing said against it. */
function rowForLot(
  rows: ReceiveDraftLine[],
  lot: ScannedLot,
): ReceiveDraftLine | undefined {
  const agrees = (held: string, read: string) => held === "" || held === read;
  return (
    rows.find(
      (row) =>
        row.batchNumber === lot.batchNumber &&
        row.expiryDate === lot.expiryDate,
    ) ??
    rows.find(
      (row) =>
        agrees(row.batchNumber, lot.batchNumber) &&
        agrees(row.expiryDate, lot.expiryDate),
    )
  );
}

/**
 * What one scan or pick does to the sheet. A product already on it is not added
 * twice: the scan selects its row's count. A product new to the sheet opens a
 * row holding one unit. A code that names a lot or a date fills them into the
 * product's row; goods of another lot than every row holds get a row of their
 * own.
 *
 * `oneMore` is a code a reader took off one more unit: it raises the count of a
 * row that has no order. An ordered row starts at what was ordered, so a scan
 * there only selects it.
 */
export function withScannedProduct(
  lines: ReceiveDraftLine[],
  product: ProductSearchResult,
  lot?: ScannedLot,
  oneMore = false,
): { lines: ReceiveDraftLine[]; focusKey: string; added: boolean } {
  const rows = lines.filter((line) => isRowOf(line, product));
  const read = lot && (lot.batchNumber || lot.expiryDate) ? lot : undefined;
  const unclear = lot?.unclear ? { lotUnclear: true } : {};
  const count = lot?.countUnknown ? "" : "1";
  if (rows.length === 0) {
    const added = {
      ...lineFromProduct(product),
      quantity: count,
      batchNumber: read?.batchNumber ?? "",
      expiryDate: read?.expiryDate ?? "",
      ...(lot?.countUnknown ? { cartonApplied: true } : {}),
      ...unclear,
    };
    return { lines: [...lines, added], focusKey: added.key, added: true };
  }
  const held = read ? rowForLot(rows, read) : rows[0];
  const split = held ? null : withAnotherLot(lines, rows[rows.length - 1].key);
  const key = held?.key ?? split!.focusKey!;
  const tallied = oneMore ? countedOneMore(lines, held, lot) : lines;
  return {
    lines: lot
      ? (split?.lines ?? tallied).map((line) =>
          line.key === key
            ? {
                ...line,
                batchNumber: read?.batchNumber || line.batchNumber,
                expiryDate: read?.expiryDate || line.expiryDate,
                quantity:
                  split || (lot?.countUnknown && !line.cartonApplied)
                    ? count
                    : line.quantity,
                ...(lot?.countUnknown ? { cartonApplied: true } : {}),
                ...unclear,
              }
            : line,
        )
      : tallied,
    focusKey: key,
    added: Boolean(split),
  };
}

/**
 * The rows with one unit more on `row`. An ordered row and a carton's code add
 * none, and a count that is no number stays as it is.
 */
function countedOneMore(
  lines: ReceiveDraftLine[],
  row: ReceiveDraftLine | undefined,
  lot: ScannedLot | undefined,
): ReceiveDraftLine[] {
  if (row?.ordered !== null || lot?.countUnknown) return lines;
  return lines.map((line) => {
    const counted = typedAmount(line.quantity);
    return line.key === row.key && Number.isFinite(counted)
      ? { ...line, quantity: decimalForInput(counted + 1, 3) }
      : line;
  });
}

/**
 * Pasted rows land on the sheet as quantities, not as additions: a row for the
 * same product, lot, expiry and unit as one on the sheet replaces its count, so
 * pasting "26" where the order expected 30 gives 26, never 56. Two rows of one
 * product in different lots stay apart, also across pastes, as the shelf and
 * the recall record need them so.
 *
 * A row the catalogue does not know is handed back in ``unmatched`` for the
 * screen to name, so a delivery of thirty rows with three misspelt codes does
 * not post twenty-seven lines in silence.
 */
export function withImportedLines(
  lines: ReceiveDraftLine[],
  imported: ImportedLine[],
): { lines: ReceiveDraftLine[]; unmatched: ImportedLine[] } {
  const next = [...lines];
  const unmatched: ImportedLine[] = [];
  // The lines this paste has already written to: a second delivery row landing
  // on one would overwrite the first.
  const claimed = new Set<string>();
  for (const row of imported) {
    const line = lineFromImport(row);
    if (!line.productTemplateId && !line.itemId) {
      unmatched.push(row);
      continue;
    }
    let index = next.findIndex(
      (current) => !claimed.has(current.key) && sameDeliveryRow(current, line),
    );
    if (index < 0) {
      // The first pasted row of a product lands on the order line waiting for
      // it: the delivery replaces the promised count, and the order's
      // provenance and price stay. Only a row still holding just a count can
      // take a delivery; one that names a lot is a delivery row, and a lot
      // arriving later is a second row.
      index = next.findIndex(
        (current) =>
          !claimed.has(current.key) &&
          current.sourcePoLineId !== null &&
          awaitsDelivery(current) &&
          sameProduct(current, line),
      );
    }
    if (index < 0) {
      // Failing an order line, a row typed by hand is the reader's place for
      // this product, so the delivery replaces its count, while the row is
      // still only a count.
      index = next.findIndex(
        (current) =>
          !claimed.has(current.key) &&
          awaitsDelivery(current) &&
          sameProduct(current, line),
      );
    }
    if (index >= 0) {
      claimed.add(next[index].key);
      next[index] = mergeImportedLine(next[index], line);
      continue;
    }
    // A further delivery row of a product the order is waiting for must be
    // credited to that order line too, or the order reads short after a
    // delivery that came in full.
    const order = next.find(
      (current) =>
        current.sourcePoLineId !== null && sameProduct(current, line),
    );
    const added = order
      ? {
          ...line,
          sourcePoLineId: order.sourcePoLineId,
          uomId: line.uomId ?? order.uomId,
          uomSymbol: line.uomSymbol ?? order.uomSymbol,
          unitPrice: line.unitPrice || order.unitPrice,
          taxRate: line.taxRate || order.taxRate,
        }
      : line;
    claimed.add(added.key);
    next.push(added);
  }
  return { lines: next, unmatched };
}

function sameProduct(a: ReceiveDraftLine, b: ReceiveDraftLine): boolean {
  return (
    (a.productTemplateId !== null &&
      a.productTemplateId === b.productTemplateId) ||
    (a.itemId !== null && a.itemId === b.itemId)
  );
}

/**
 * Whether a row holds nothing but a count: no lot and no expiry. Such a row
 * waits for the goods, so a delivery may state its count and identity; one that
 * names a lot is a delivery row and must keep its count.
 */
function awaitsDelivery(line: ReceiveDraftLine): boolean {
  return line.batchNumber === "" && line.expiryDate === "";
}

/**
 * Whether two rows describe one delivery row: the same product, in the same
 * lot, expiring the same day, counted in a unit they can be added in. A row
 * that states no unit is counted in the line's; two stated units that differ
 * cannot be one quantity.
 */
function sameDeliveryRow(
  current: ReceiveDraftLine,
  incoming: ReceiveDraftLine,
): boolean {
  if (!sameProduct(current, incoming)) return false;
  if (
    current.batchNumber !== incoming.batchNumber ||
    current.expiryDate !== incoming.expiryDate
  ) {
    return false;
  }
  return (
    current.uomId === null ||
    incoming.uomId === null ||
    current.uomId === incoming.uomId
  );
}

function mergeImportedLine(
  current: ReceiveDraftLine,
  incoming: ReceiveDraftLine,
): ReceiveDraftLine {
  return {
    ...current,
    quantity: incoming.quantity,
    batchNumber: incoming.batchNumber || current.batchNumber,
    expiryDate: incoming.expiryDate || current.expiryDate,
    unitPrice: incoming.unitPrice || current.unitPrice,
    taxRate: incoming.taxRate || current.taxRate,
    uomId: current.uomId ?? incoming.uomId,
  };
}

/**
 * The supplier's order, laid over the sheet. A row typed before the order
 * arrived keeps its count and gains the order's expected count, price and
 * source line. It takes the first order line of its product; a second one is a
 * second count at a second price and keeps a row of its own. Rows the order
 * does not mention stay as they are. The caller has already removed the
 * previous order's rows.
 */
export function withOrderLines(
  lines: ReceiveDraftLine[],
  openLines: OpenPurchaseOrderLine[],
): ReceiveDraftLine[] {
  const next = [...lines];
  for (const open of openLines) {
    // The same order line already on the sheet keeps its row, so laying an
    // order twice does not add it twice.
    let index = next.findIndex((line) => line.sourcePoLineId === open.poLineId);
    if (index < 0) {
      index =
        open.productTemplateId === null
          ? -1
          : next.findIndex(
              (line) =>
                line.sourcePoLineId === null &&
                line.productTemplateId === open.productTemplateId,
            );
    }
    if (index < 0) {
      next.push(lineFromOrderLine(open));
      continue;
    }
    const line = next[index];
    next[index] = {
      ...line,
      ordered: open.outstanding,
      sourcePoLineId: open.poLineId,
      ...(line.sourcePoLineId === null && {
        beforeOrder: { unitPrice: line.unitPrice, taxRate: line.taxRate },
      }),
      uomId: line.uomId ?? open.uomId,
      uomSymbol: line.uomSymbol ?? open.uomSymbol,
      unitPrice: line.unitPrice || open.unitPrice || "",
      taxRate: line.taxRate || decimalForInput(open.taxRate),
    };
  }
  return next;
}

/**
 * The sheet without its order: the rows the order brought go, and a row the
 * person had taken in before it stays as they left it.
 */
export function withoutOrderLines(
  lines: ReceiveDraftLine[],
): ReceiveDraftLine[] {
  return lines.filter(isTakenIn).map(({ beforeOrder, ...line }) => ({
    ...line,
    ...beforeOrder,
    ordered: null,
    sourcePoLineId: null,
  }));
}

/** Whether the person put the row on the sheet, not the order alone. */
export function isTakenIn(line: ReceiveDraftLine): boolean {
  return line.sourcePoLineId === null || line.beforeOrder !== undefined;
}

/** The number a box on the sheet holds; `NaN` for text that is none. */
export function typedAmount(text: string): number {
  return Number(typedDecimal(text));
}

export function isHeld(line: ReceiveDraftLine): boolean {
  return typedAmount(line.heldQuantity) > 0;
}

export function toDocumentCreate(args: {
  /** What the source chose: a receipt, or an internal receipt. */
  docType: DocumentType;
  partnerId: string | null;
  targetLocationId: string;
  externalReference: string;
  lines: ReceiveDraftLine[];
  /** Prices came from an order or the accounting toggle: send them. */
  includePrices: boolean;
  /** Other modules' fields on the document. */
  metaData?: DocumentMetaData;
}): DocumentCreate {
  return {
    type: args.docType,
    partner_id: args.partnerId || undefined,
    target_location_id: args.targetLocationId,
    external_reference: args.externalReference.trim() || undefined,
    meta_data: sentMetaData(args.metaData),
    lines: args.lines.map((line) => ({
      item_id: line.itemId || undefined,
      product_template_id: line.productTemplateId || undefined,
      name: line.name || undefined,
      sku: line.sku || undefined,
      barcode: line.barcode || undefined,
      expected_quantity: typedDecimal(line.quantity),
      uom_id: line.uomId || undefined,
      batch_number: line.batchNumber || undefined,
      expiry_date: line.expiryDate || undefined,
      rejected_expiry_date: line.rejectedExpiryDate,
      target_location_id: line.targetLocationId || undefined,
      source_po_line_id: line.sourcePoLineId || undefined,
      // The count of a row nobody ordered is no expectation to exceed when the
      // goods are counted again on a phone.
      expected_is_count: line.sourcePoLineId ? undefined : true,
      ...(isHeld(line)
        ? {
            held_quantity: typedDecimal(line.heldQuantity),
            discrepancy_code: line.heldCode,
          }
        : {}),
      // A line from the order carries the agreed price even while the screen
      // hides prices; a hand-entered line has one only when accounting asked
      // for it.
      unit_price:
        args.includePrices || line.sourcePoLineId
          ? line.unitPrice || undefined
          : undefined,
      tax_rate:
        args.includePrices || line.sourcePoLineId
          ? typedDecimal(line.taxRate) || undefined
          : undefined,
      meta_data: sentMetaData(line.metaData),
    })),
  };
}

/**
 * The same goods in another lot: a row under this one, on the same order line,
 * with its count, lot and date still to be typed.
 */
export function withAnotherLot(
  lines: ReceiveDraftLine[],
  key: string,
): { lines: ReceiveDraftLine[]; focusKey: string | null } {
  const at = lines.findIndex((line) => line.key === key);
  if (at < 0) return { lines, focusKey: null };
  const added: ReceiveDraftLine = {
    ...lines[at],
    key: newUuid(),
    ordered: null,
    quantity: "",
    batchNumber: "",
    expiryDate: "",
    rejectedExpiryDate: undefined,
    anotherLot: true,
    cartonApplied: undefined,
    heldQuantity: "",
    metaData: undefined,
  };
  return {
    lines: [...lines.slice(0, at + 1), added, ...lines.slice(at + 1)],
    focusKey: added.key,
  };
}

/** The date a person chose for a lot the server asked about. */
export interface ChosenLotDate {
  /** The line the question named, counted as the sheet sent them. */
  lineNumber: number;
  chosen: string;
  rejected: string;
}

/** Each chosen date goes on every row that brings that lot. */
export function withChosenDates(
  lines: ReceiveDraftLine[],
  dates: ChosenLotDate[],
): ReceiveDraftLine[] {
  const product = (line: ReceiveDraftLine) =>
    line.productTemplateId ?? line.itemId ?? line.name;
  return dates.reduce((rows, date) => {
    const asked = rows[date.lineNumber - 1];
    if (!asked) return rows;
    return rows.map((row) =>
      product(row) === product(asked) &&
      row.batchNumber.trim() === asked.batchNumber.trim()
        ? {
            ...row,
            expiryDate: date.chosen,
            rejectedExpiryDate: date.rejected,
          }
        : row,
    );
  }, lines);
}

/** The quantity only when one unit covers all lines. */
export function draftTotals(lines: ReceiveDraftLine[]): {
  count: number;
  quantity: string | null;
  unit: string | null;
} {
  if (lines.length === 0) return { count: 0, quantity: null, unit: null };
  const unit = lines[0].uomSymbol;
  const sameUnit = lines.every((line) => line.uomSymbol === unit);
  if (!sameUnit || !unit) {
    return { count: lines.length, quantity: null, unit: null };
  }
  const total = lines.reduce(
    (sum, line) => sum + (typedAmount(line.quantity) || 0),
    0,
  );
  return {
    count: lines.length,
    quantity: String(Math.round(total * 1e6) / 1e6),
    unit,
  };
}

export interface ShortDelivery {
  /** Order lines the delivery does not cover in full. */
  count: number;
  /** The row of each short order line that shows the mark. */
  rowKeys: Set<string>;
}

/**
 * Order lines the delivery does not cover in full, counted over the order and
 * not the sheet: a line the reader removed because it did not arrive is still
 * owed.
 *
 * A delivery that came in several lots shares one order line between its rows,
 * so their counts are summed. The mark goes on the row that carries the order's
 * count; a line with no row left has nothing to mark, but is still counted.
 */
export function shortDelivery(
  lines: ReceiveDraftLine[],
  orderLines: OpenPurchaseOrderLine[],
): ShortDelivery {
  const arrived = new Map<string, number>();
  for (const line of lines) {
    if (line.sourcePoLineId === null) continue;
    arrived.set(
      line.sourcePoLineId,
      (arrived.get(line.sourcePoLineId) ?? 0) +
        (typedAmount(line.quantity) || 0),
    );
  }

  const short = orderLines.filter(
    (open) => (arrived.get(open.poLineId) ?? 0) < Number(open.outstanding),
  );
  const rowKeys = new Set<string>();
  for (const open of short) {
    const rows = lines.filter((line) => line.sourcePoLineId === open.poLineId);
    const carrying = rows.find((line) => line.ordered !== null) ?? rows[0];
    if (carrying) rowKeys.add(carrying.key);
  }
  return { count: short.length, rowKeys };
}

/** What the sheet can be refused for, in the vocabulary the catalogues use. */
export type DraftProblem =
  "noWarehouse" | "noLines" | "noProduct" | "noQuantity" | "heldAboveReceived";

/** `lineKey` is the row whose own value is the cause, when one is. */
export interface DraftRefusal {
  problem: DraftProblem;
  lineKey?: string;
}

/**
 * Everything that stops the sheet from being posted; of the rows, only the
 * first whose own value refuses it.
 */
export function draftProblems(
  lines: ReceiveDraftLine[],
  targetLocationId: string,
): DraftRefusal[] {
  const problems: DraftRefusal[] = [];
  if (!targetLocationId) problems.push({ problem: "noWarehouse" });
  if (lines.length === 0) {
    problems.push({ problem: "noLines" });
    return problems;
  }
  for (const line of lines) {
    if (!line.productTemplateId && !line.itemId) {
      problems.push({ problem: "noProduct" });
      return problems;
    }
    const quantity = typedAmount(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      problems.push({ problem: "noQuantity", lineKey: line.key });
      return problems;
    }
    if (typedAmount(line.heldQuantity) > quantity) {
      problems.push({ problem: "heldAboveReceived", lineKey: line.key });
      return problems;
    }
  }
  return problems;
}

/**
 * The rows a `RECEIPT_EXPIRY_REQUIRED` refusal names. The server numbers the
 * lines of a receipt it has just created in the order the sheet sent them, so a
 * row's place on the sheet is its line number less one.
 */
export function undatedRows(
  named: Record<string, unknown>[] | null,
  lines: ReceiveDraftLine[],
): ReceiveDraftLine[] {
  const rows: ReceiveDraftLine[] = [];
  for (const row of named ?? []) {
    const line = lines[Number(row.line_number) - 1];
    if (line && !rows.includes(line)) rows.push(line);
  }
  return rows;
}

/**
 * A customer's goods come back from a customer. An internal receipt names
 * nobody, and its field is hidden.
 */
export function partnerTypesFor(source: ReceiveSource): readonly PartnerType[] {
  return source === "return" ? CUSTOMER_ROLE_TYPES : SUPPLIER_ROLE_TYPES;
}

export function patchRow(
  lines: ReceiveDraftLine[],
  key: string,
  patch: RowPatch,
) {
  return lines.map((row) => {
    if (row.key !== key) return row;
    const change = typeof patch === "function" ? patch(row) : patch;
    // The answer about a lot's date holds only for that lot and that date.
    const restated = "batchNumber" in change || "expiryDate" in change;
    return {
      ...row,
      ...(restated && { rejectedExpiryDate: undefined }),
      ...change,
    };
  });
}

export function dropRow(lines: ReceiveDraftLine[], key: string) {
  return lines.filter((row) => row.key !== key);
}

/** Two sheets that hold the same rows, whatever keys React gave them. */
function sameRows(a: ReceiveDraftLine[], b: ReceiveDraftLine[]): boolean {
  const rows = (lines: ReceiveDraftLine[]) =>
    JSON.stringify(lines.map(({ key: _key, ...row }) => row));
  return rows(a) === rows(b);
}

/**
 * Whether leaving would lose work. What an order link loaded (its supplier and
 * unchanged lines) is still on the order; anything changed or typed is work.
 */
export function sheetHasWork(args: {
  lines: ReceiveDraftLine[];
  externalReference: string;
  partnerId: string;
  linkedPartnerId: string | null;
  orderLines: OpenPurchaseOrderLine[];
}): boolean {
  const asLoaded =
    args.lines.length === 0 ||
    sameRows(args.lines, withOrderLines([], args.orderLines));
  return (
    !asLoaded ||
    args.externalReference.trim().length > 0 ||
    (args.partnerId.length > 0 && args.partnerId !== args.linkedPartnerId)
  );
}
