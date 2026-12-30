import type { components } from "@/types/api-generated";
import type { WithServerDefaults } from "@/types/request";
// Warehouse document types.

/**
 * Every document type the module knows, in the order screens present them.
 *
 * The code is an identifier, never a label. A type's name is
 * `warehouse:types.<CODE>` or `warehouse:typesShort.<CODE>`:
 *
 * - `typesShort` for dense, repeated rows (register chips, type column). Polish
 *   carries the paperwork codes (PZ, WZ…), other languages the bare name.
 * - `types` wherever there is room to say what the type is (list tabs, "New
 *   document" menu, approval thresholds); Polish appends the code in brackets,
 *   which matches the number prefixes of its profile preset.
 */
export const DOCUMENT_TYPES = [
  "IN",
  "OUT",
  "INT",
  "INTERNAL_IN",
  "INTERNAL_OUT",
  "CORRECTION",
  "SCRAP",
] as const satisfies readonly DocumentType[];

export type DocumentType = components["schemas"]["DocumentType"];
export type DocumentStatus = components["schemas"]["DocumentStatus"];
export type DocumentLineStatus = components["schemas"]["DocumentLineStatus"];
export type DocumentDiscrepancyCode =
  components["schemas"]["DocumentDiscrepancyCode"];

/**
 * Types that reserve stock when confirmed, mirroring the backend's
 * `needs_quant_reservation`: only cancelling these gives stock back.
 */
const RESERVING_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "OUT",
  "INTERNAL_OUT",
  "INT",
  "SCRAP",
  "RW",
]);

/** Cancelling a document of this type and status releases a reservation. */
export function cancelReleasesStock(type: string, status: string): boolean {
  return (
    RESERVING_DOCUMENT_TYPES.has(type) &&
    (status === "CONFIRMED" || status === "PENDING_APPROVAL")
  );
}

export const RECEIPT_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "IN",
  "INTERNAL_IN",
  "PZ",
  "PW",
]);

/** A receipt with nothing counted or held on any line. */
function isEmptyReceipt(
  doc: Pick<WarehouseDocument, "type" | "lines">,
): boolean {
  if (!RECEIPT_DOCUMENT_TYPES.has(doc.type)) return false;
  return doc.lines.every(
    (line) =>
      Number(line.done_quantity ?? 0) <= 0 &&
      Number(line.held_quantity ?? 0) <= 0,
  );
}

/** Whether this account may discard an empty confirmed receipt it started. */
export function mayCancelOwnEmptyReceipt(
  doc: Pick<
    WarehouseDocument,
    "type" | "status" | "created_by" | "confirmed_by" | "lines"
  >,
  userId: string | undefined,
): boolean {
  if (!userId || !isEmptyReceipt(doc)) return false;
  if (doc.status !== "CONFIRMED" && doc.status !== "PENDING_APPROVAL") {
    return false;
  }
  return doc.created_by === userId || doc.confirmed_by === userId;
}

/**
 * Types one press of "Undo" reverses, mirroring the backend's `UNDOABLE_TYPES`
 * (warehouse/document_correction_service.py). A mistake in a correction or a
 * stock take is another document, not the absence of the first.
 */
export const UNDOABLE_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "IN",
  "INTERNAL_IN",
  "OUT",
  "INTERNAL_OUT",
  "INT",
  "SCRAP",
]);

/**
 * Whether a receipt held part of a line back: those goods are in quarantine,
 * out of the reversal's reach, so the server refuses the undo.
 */
export function holdsGoodsBack(
  lines: ReadonlyArray<{ held_quantity?: number | string | null }> | undefined,
): boolean {
  return (lines ?? []).some((line) => Number(line.held_quantity ?? 0) > 0);
}

/**
 * Whether a posted document moved nothing: every line was closed at zero.
 * There is then nothing to take back, and the server refuses the undo.
 */
export function postedNothing(
  lines: ReadonlyArray<{ done_quantity?: number | string | null }> | undefined,
): boolean {
  return (
    !!lines?.length &&
    lines.every(
      (line) => line.done_quantity != null && Number(line.done_quantity) === 0,
    )
  );
}

/** The verb "Undo" wears for a document type, in the warehouse's own words. */
export function undoLabelKey(type: string): string {
  if (type === "OUT" || type === "INTERNAL_OUT")
    return "warehouse:actions.undoIssue";
  if (type === "INT") return "warehouse:actions.undoMove";
  if (type === "SCRAP") return "warehouse:actions.undoScrap";
  return "warehouse:actions.undoReceive";
}

/**
 * Types whose correction moves stock the other way, mirroring the backend's
 * `correction_sign` (warehouse/document_types.py): the lines are signed deltas,
 * inverted for a dispatch-like original. Less scrapped puts goods back, so the
 * delta's own sign would mislabel them "Removed".
 */
const DISPATCH_LIKE_ORIGINALS: ReadonlySet<string> = new Set([
  "OUT",
  "WZ",
  "INTERNAL_OUT",
  "RW",
  "SCRAP",
]);

/** Which way a correction moves stock, by the corrected document's type. `1`
 * (the delta as written) for receipt-like originals and when the field is null
 * or missing. */
export function correctionStockSign(
  originalType: string | null | undefined,
): 1 | -1 {
  return originalType && DISPATCH_LIKE_ORIGINALS.has(originalType) ? -1 : 1;
}

const PICKED_BEFORE_POSTING: ReadonlySet<string> = new Set([
  "OUT",
  "INT",
  "INTERNAL_OUT",
]);

/** The types whose goods can be picked from the shelves before they leave. */
export function isPickedBeforePosting(type: string): boolean {
  return PICKED_BEFORE_POSTING.has(type);
}

/**
 * Whether a completed document can take a quantity correction. The API refuses
 * to correct a correction or stock-take adjustment, and a document recording
 * another step's movement posted nothing to restate.
 */
export function canCorrectDocument(doc: {
  status: string;
  type: string;
  stock_already_applied?: boolean;
  corrects_document_id?: string | null;
}): boolean {
  return (
    doc.status === "COMPLETED" &&
    doc.type !== "CORRECTION" &&
    !doc.corrects_document_id &&
    doc.type !== "ADJUSTMENT" &&
    !doc.stock_already_applied
  );
}

/**
 * Whether a draft may be planned rather than posted now: any future date, and
 * for an issue today too, since a picking session starts on a planned document.
 */
export function mayBePlanned(
  type: string,
  scheduledDate: string | null | undefined,
  today: string,
): boolean {
  return (!!scheduledDate && scheduledDate > today) || type === "OUT";
}

export type TaxHandling = "NONE" | "SIMPLE_RATE" | "PER_LINE_RATE";

/**
 * The types whose lines carry price and VAT; a transfer, correction and
 * write-off ask for none. The backend's `carries_value` asks the same.
 */
const VALUE_CARRYING_TYPES: ReadonlySet<string> = new Set([
  "IN",
  "OUT",
  "INTERNAL_IN",
  "INTERNAL_OUT",
  "PZ",
  "WZ",
  "PW",
  "RW",
]);

/**
 * Whether a screen may show price, VAT, totals or a value warning: the
 * organization tracks stock value and the type carries a price. Display only;
 * stored values stay and the register lists them.
 */
export function showsDocumentValue(
  type: string,
  tracksValue: boolean,
): boolean {
  return tracksValue && VALUE_CARRYING_TYPES.has(type);
}

/**
 * Whether a document list quotes the value. Wider than the form's question:
 * a posted correction or write-off carries the money it moved.
 */
export function listsDocumentValue(
  type: string,
  tracksValue: boolean,
): boolean {
  if (type === "CORRECTION" || type === "SCRAP") return tracksValue;
  return showsDocumentValue(type, tracksValue);
}

export type DocumentSummary = components["schemas"]["DocumentSummary"];

export type DocumentReference = components["schemas"]["DocumentReference"];

export type CorrectionCreate = components["schemas"]["CorrectionCreate"];

export type ReturnCreate = components["schemas"]["ReturnCreate"];

export type DocumentProfile = components["schemas"]["DocumentProfileSchema"];

/** One registered pick order, as the warehouse settings offer it. */
export type PickOrderStrategy =
  components["schemas"]["PickOrderStrategySchema"];

export interface DocumentProfileUpdate {
  name?: string;
  value_tracking_enabled?: boolean;
  tax_handling?: TaxHandling;
  default_tax_rate?: string | number | null;
  require_partner_tax_id?: boolean | null;
  require_unit_price?: boolean;
  confirm_shelf_by_scan?: boolean;
  /** The shelf goods coded Damage or Quality hold are received onto; null names none. */
  quarantine_location_id?: string | null;
  numbering_format?: string;
  number_padding?: number;
  type_labels?: Record<string, string> | null;
  default_unit?: string;
  visible_line_fields?: string[];
  print_template?: string;
  /** The organization's own template rendered on the printout. */
  default_template_id?: string | null;
  default_currency?: string | null;
  approval_threshold?: string | number | null;
  approval_required_for_types?: string[];
  /** The registered pick order the warehouse is walked by; null walks the default. */
  pick_order_strategy?: string | null;
  /** Carrier name → its tracking page with `{tracking_number}`; `{}` clears. */
  tracking_url_templates?: Record<string, string> | null;
}

export type DocumentLine = components["schemas"]["DocumentLineSchema"];

/** What a caller sends to complete a document; the unit confirmation and the as-planned flag it does not need are the server's defaults. */
export type DocumentCompletePayload = WithServerDefaults<
  components["schemas"]["DocumentComplete"],
  "unit_confirmed_over_template" | "complete_as_planned"
>;

export type WarehouseDocument = components["schemas"]["DocumentSchema"];

/** The reserve move an alert proposes, its lines already prepared. */
export type ReplenishmentProposal =
  components["schemas"]["ReplenishmentProposalDTO"];

/** The transfer posting a proposal made: its number, and whether it waits. */
export type ReplenishmentMove = components["schemas"]["DocumentStateDTO"];

/** Lots and expiry dates a one-step posting carries; it has no quantities. */
export type DocumentTrackingPayload = components["schemas"]["DocumentTracking"];

/** To do's two work lists and the decisions waiting on a person. */
export type DocumentsTodoResponse =
  components["schemas"]["DocumentsTodoResponse"];

/** One task on To do, whatever it was derived from. */
export type WorkItem = components["schemas"]["WorkItemSchema"];
export type WorkItemMeasures = components["schemas"]["WorkItemMeasures"];

/** What waits on a decision; To do shows its quarantine holds. */
export type TodoDecisions = DocumentsTodoResponse["decisions"];
export type QuarantineHold = components["schemas"]["QuarantineHoldSchema"];

export type DocumentLineCreate = components["schemas"]["DocumentLineCreate"];

export type DocumentCreate = components["schemas"]["DocumentCreate"];

// An alias, not a copy: the server reads which keys a PATCH carries
// (backend/AGENTS.md §2b), and null means "clear this".
export type DocumentUpdate = components["schemas"]["DocumentUpdate"];

export type DocumentListResponse =
  components["schemas"]["DocumentListResponse"];

/**
 * A document as the list carries it: no lines, but `line_count`,
 * `unit_progress`, `first_lines` and the `module_lines` a module's column
 * reads.
 */
export type WarehouseDocumentRow =
  components["schemas"]["DocumentListRowSchema"];

export type DocumentRowListResponse =
  components["schemas"]["DocumentRowListResponse"];

// ─── Register types ───────────────────────────────────────────────────────────

export type RegisterDocumentRow = components["schemas"]["RegisterDocumentRow"];

export type RegisterCurrencyTotal =
  components["schemas"]["RegisterCurrencyTotal"];

/** One side of the window's money: what came in, what went out, or other. */
export type RegisterDirectionTotal =
  components["schemas"]["RegisterDirectionTotal"];

export type RegisterGroup = components["schemas"]["RegisterGroup"];

/** One page of one group's documents. */
export type RegisterRowsResponse =
  components["schemas"]["PaginatedResponse_RegisterDocumentRow_"];

export type RegisterResponse = components["schemas"]["RegisterResponse"];

export interface RegisterParams {
  date_from: string;
  date_to: string;
  type?: string;
  status?: string;
  partner_id?: string;
  location_id?: string;
  /** A part of a document number; the date window then does not apply. */
  number?: string;
  group_by?: "type" | "partner" | "location" | "month";
  output_format?: "csv";
}

/** Query for one group's row page. */
export interface RegisterRowsParams {
  date_from: string;
  date_to: string;
  /** The group to page through; "" is the no-partner/no-location bucket. */
  group_key: string;
  group_by?: "type" | "partner" | "location" | "month";
  type?: string;
  status?: string;
  partner_id?: string;
  location_id?: string;
  number?: string;
  offset?: number;
  limit?: number;
}

export type DocumentApprovalStatus =
  "PENDING" | "APPROVED" | "REJECTED" | "IN_PROGRESS";

export interface DocumentApproval {
  id: string;
  status: DocumentApprovalStatus;
  requested_by: string;
  approver_user_id: string | null;
  notes: string | null;
  created_at: string;
  decided_at: string | null;
}

/**
 * Whether confirming would send a document to approval, answered by the
 * backend's own rule so the confirm dialog cannot disagree with confirmation.
 */
export type DocumentApprovalRequirement =
  components["schemas"]["DocumentApprovalRequirement"];

export type InventoryPeriod = components["schemas"]["InventoryPeriodSchema"];

export type OpenDocumentsInPeriod =
  components["schemas"]["OpenDocumentsInPeriod"];

/** What an opening-stock sheet became: one draft receipt, or nothing. */
export type OpeningStockImportResponse =
  components["schemas"]["OpeningStockImportResponse"];
