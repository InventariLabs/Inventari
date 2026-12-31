import type { ReactNode } from "react";
import type { OnHand } from "@/modules/shared/components/OnHandNote";

/**
 * Product picked from the search dropdown. Structurally identical to
 * `ProductSearchResult` from the documents API.
 */
export interface LineItemProduct {
  product_template_id?: string | null;
  /** Present when the search was scoped to stock in a location. */
  item_id?: string | null;
  available_quantity?: number | string | null;
  /**
   * What the shelf holds free of the product, of the row's batch and of the
   * stock with no batch: a line may draw wider than the row's record.
   */
  shelf_quantity?: number | string | null;
  lot_quantity?: number | string | null;
  batchless_quantity?: number | string | null;
  /** A summed row only: all a write-off of it can take. */
  undated_quantity?: number | string | null;
  /** What makes two rows of one product on one shelf two rows. */
  expiry_date?: string | null;
  serial_number?: string | null;
  /** The label stuck on a per-record row's record; a merged row names none. */
  label_code?: string | null;
  /** The batch a per-record row holds; a merged row names none. */
  batch_number?: string | null;
  /**
   * The day this record was added ("Added on" on the product card). Per-record
   * stock rows only: a merged row is a shelf total with no single day. It helps
   * tell two unmarked twins apart.
   */
  added_date?: string | null;
  /**
   * True for the total of several interchangeable records; `item_id` then names
   * one of them, but the row is not that record.
   */
  merged?: boolean | null;
  /** The shelf a hit stands on — a zone's search covers the shelves below it. */
  location_name?: string | null;
  /** The same shelf by id, for the check against the document's source. */
  location_id?: string | null;
  uom_symbol?: string | null;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  brand?: string | null;
  image_url?: string | null;
  uom_id?: string | null;
  /** Catalogue hits only: what the product last cost, when it has a price. */
  purchase_price?: string | number | null;
  /** The rate a line of this product takes under the organization's tax handling. */
  tax_rate?: string | number | null;
}

/**
 * Unified line shape for document and purchase-order editors.
 * Adapters map their module line types onto this:
 * - documents: `ReceiptDraftLine._key` → `key`
 * - purchase orders: `POLineInput.id` → `key`, `quantity_ordered` → `quantity`
 */
export interface LineItem {
  key: string;
  item_id?: string | null;
  product_template_id?: string | null;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  brand?: string | null;
  image_url?: string | null;
  quantity: number;
  uom_id?: string | null;
  unit_price?: string;
  tax_rate?: string;
  batch_number?: string;
  serial_number?: string;
  expiry_date?: string;
  notes?: string;
  /** What stock holds of the picked row; absent for a typed or catalogue pick. */
  onHand?: OnHand | null;
}

/**
 * Per-line validation errors, shown next to the offending field. The parent
 * form keys them by the line's `key`, not by index, so they stay attached after
 * remove, reorder or consolidate.
 */
export interface LineItemErrors {
  name?: string;
  quantity?: string;
  unit_price?: string;
  tax_rate?: string;
}

export type LineItemsMode = "document" | "purchase-order";

export interface LineItemsEditorFeatures {
  scan?: boolean;
  /**
   * The host listens with `useScannerInput`: a code read while a line's name or
   * number field has the focus is the reader's, and the field keeps what was
   * typed.
   */
  hardwareScan?: boolean;
  quickAdd?: boolean;
  consolidate?: boolean;
  optionalFields?: boolean;
  valueFields?: boolean;
  taxField?: boolean;
  totals?: boolean;
  /**
   * The host takes a hardware scanner's codes: one read while a row's field has
   * the focus goes to the host, and the field keeps its value.
   */
  hearsScanner?: boolean;
}

/**
 * A search narrowed to one place, such as the source of an issue or a move. The
 * list says so, and shows a product that stands only elsewhere with its place
 * instead of reporting it as not found.
 */
export interface LineItemSearchScope {
  /** What the list is limited to, e.g. "Products in Dry Goods". */
  hint: string;
  /** Matches that stand outside the scope; empty while there are none. */
  elsewhere: LineItemProduct[];
  /** Where one of them stands, e.g. "in Fridge B". */
  elsewhereLabel: (storage: string) => string;
  /** The way out, e.g. "Change source location". */
  changeLabel: string;
  onChange: () => void;
}

/**
 * The way out of a search that did not find the typed name, where a line has to
 * name a catalogue product: the name becomes a new product.
 */
export interface LineItemCreateNew {
  /** The offer, e.g. "Add “Dell laptop” as a new product". */
  label: (name: string) => string;
  onCreate: (lineKey: string, name: string) => void;
}

export interface LineItemSearchState {
  results: LineItemProduct[];
  isLoading: boolean;
  /** Why the last search could not be answered; null while it could. */
  error: string | null;
  scope?: LineItemSearchScope;
  createNew?: LineItemCreateNew;
  onQuery: (query: string) => void;
  onClear: () => void;
}

export interface LineItemsScanState {
  open: boolean;
  loading: boolean;
  error: string | null;
  cameraActive: boolean;
  torchOn: boolean;
  /** The camera that started has a torch; without one no button is drawn. */
  torchAvailable: boolean;
  onToggle: () => void;
  onToggleTorch: () => void;
  /**
   * Typing a code instead of scanning it. Without it a reader with no webcam,
   * or with the camera permission refused, has no way to enter a code.
   */
  onManualCode?: (code: string) => void;
}

export interface LineItemsTotals {
  subtotal: string;
  tax: string;
  total: string;
}

export type RenderUomSelect = (
  value: string | null,
  onChange: (uomId: string | null) => void,
  /**
   * The unit of the line's product, when it has one: only units that convert
   * into it are offered. A line typed by hand is offered every unit.
   */
  convertibleTo: string | null,
) => ReactNode;

export interface LineItemsEditorLabels {
  lines: string;
  addLine: string;
  scanOpen: string;
  scanClose: string;
  scanHint: string;
  torchOn: string;
  torchOff: string;
  emptyHint: string;
  item: string;
  quantity: string;
  unitColumn: string;
  unitPrice: string;
  lineValue: string;
  taxRate: string;
  /**
   * What a blank field means: a rate the server applies on its own. An editor
   * whose blank really is zero passes none.
   */
  taxRatePlaceholder?: string;
  removeLine: string;
  clearProduct: string;
  noResults: string;
  /** Said under `noResults` where a line nobody found is kept as typed in. */
  noResultsAdHoc?: string;
  /** Prefixes the quantity on a stock hit, e.g. "In stock: 7 pcs". */
  inStock?: string;
  expiryLabel?: string;
  /** Prefixes the shelf a stock hit stands on, e.g. "Location: Regal A". */
  storageLabel?: string;
  /** Prefixes a stock hit's landing date, e.g. "Added: 12 Sep 2026". */
  addedLabel?: string;
  adHocBadge?: string;
  adHocBadgeTooltip?: string;
  scanOpening?: string;
  scanProcessing?: string;
  /** Manual code entry inside the scan panel — required with `onManualCode`. */
  scanManualLabel?: string;
  scanManualPlaceholder?: string;
  scanManualSubmit?: string;
  showOptionalFields?: string;
  hideOptionalFields?: string;
  consolidate?: string;
  batchNumber?: string;
  serialNumber?: string;
  expiryDate?: string;
  expiryFieldHiddenHint?: string;
  showExpiryField?: string;
  hideExpiryField?: string;
  notes?: string;
  subtotal?: string;
  taxAmount?: string;
  total?: string;
}

export interface LineItemsEditorTestIds {
  shell?: string;
  desktopHeader?: string;
  rowLayout?: (index: number) => string;
  optionalPanel?: (index: number) => string;
}
