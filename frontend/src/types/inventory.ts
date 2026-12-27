// Inventory, item and storage types. What the wire sends is an alias of the
// generated schema, not a copy that can drift from it: frontend/AGENTS.md,
// "Hand-written types and the wire".
import type { components } from "./api-generated";

/** A storage type. `behavior_mode` is an open string, not a fixed list of modes. */
export type StorageType = components["schemas"]["StorageType"];

/**
 * A storage location, as the detail endpoints answer. The counts and
 * `full_path` are on the list's `StorageLocationSummary`.
 */
export type StorageLocation = components["schemas"]["StorageLocation"];

/**
 * One row of `GET /locations/archived`. `archived_at` is read from the
 * organization's journal: archiving writes no date on the location itself.
 */
export type ArchivedStorageLocation =
  components["schemas"]["ArchivedStorageLocation"];

/**
 * One row of `GET /locations`, with the counts the server computes. Not here,
 * only on the detail response: `location_details`, `location_type_id`,
 * `created_at`, `organization_id`.
 */
export type StorageLocationSummary =
  components["schemas"]["StorageLocationSummary"];

export type StorageLocationBreadcrumb =
  components["schemas"]["StorageLocationBreadcrumb"];

export type StorageLocationNode = components["schemas"]["StorageLocationNode"];

/**
 * A category as it nests inside another response (an item's `category`). The
 * categories endpoints answer with `CategoryDTO`.
 */
export type Category = components["schemas"]["Category"];

/**
 * What the categories endpoints answer with: the model plus the counts and
 * ownership flags they compute.
 */
export type CategoryDTO = components["schemas"]["CategoryDTO"];

export type ItemAttachment = components["schemas"]["ItemAttachmentSchema"];

/**
 * A record. `quantity` and `weight` are decimals and cross the wire as strings
 * (TECHNICAL_DECISIONS §18), so `+` on them concatenates.
 */
export type Item = components["schemas"]["Item"];

/**
 * The product code to show for a record: its own, or its product's. A record
 * has one of its own only when no catalogue entry stands behind it (a one-off).
 */
export function productCode(item: {
  barcode?: string | null;
  template?: { barcode?: string | null } | null;
}): string | null {
  return item.barcode || item.template?.barcode || null;
}

/** The SKU an item row shows. It is the product's: a record has none of its own. */
export function itemSku(item: Item): string | null {
  return item.template?.sku || null;
}

export type ItemCreate = components["schemas"]["ItemCreate"];
export type ItemUpdate = components["schemas"]["ItemUpdate"];
export type ItemBulkUpdate = components["schemas"]["ItemBulkUpdate"];
export type ItemListRow = components["schemas"]["ItemListRow"];
export type ItemListResponse = components["schemas"]["ItemListResponse"];

/** Totals over the whole filtered set — `GET /items/aggregates`. */
export type ItemAggregates = components["schemas"]["ItemAggregates"];

export type ArchivedItem = components["schemas"]["ArchivedItemSchema"];

export type ArchivedItemListResponse =
  components["schemas"]["ArchivedItemListResponse"];

export interface ProductLookupResult {
  name: string;
  brand?: string;
  weight?: number;
  image_url?: string;
  category_code?: string;
  sku?: string;
  is_raw_material: boolean;
  metadata: Record<string, unknown>;
}

/** A nutrition table as read off a package — the nutrition module's group. */
export interface VisionNutritionFields {
  energy_kcal?: number | null;
  proteins?: number | null;
  fat?: number | null;
  saturated_fat?: number | null;
  carbohydrates?: number | null;
  sugars?: number | null;
  fiber?: number | null;
  salt?: number | null;
  nova_group?: number | null;
  ingredients?: string | null;
}

/**
 * What a photographed label yields. The nutrition figures belong to the
 * nutrition module: they arrive under `extra.nutrition`, only when that module
 * is on and the label was printed for products.
 */
export interface VisionExtractResult {
  name: string | null;
  weight: string | null;
  expiry_date: string | null;
  production_date: string | null;
  brand: string | null;
  category: string | null;
  barcode: string | null;
  weight_value?: number | null;
  weight_uom?: string | null;
  volume_value?: number | null;
  volume_uom?: string | null;
  extra?: Record<string, unknown> & { nutrition?: VisionNutritionFields };
  /**
   * The product template a scan resolver recognised from the barcode the model
   * read off the label. Null when nothing recognised it.
   */
  resolved?: {
    name?: string | null;
    brand?: string | null;
    image_url?: string | null;
    metadata?: Record<string, unknown> | null;
  } | null;
}

export type ItemImportResponse = components["schemas"]["ItemImportResponse"];

export type ItemHistory = components["schemas"]["ItemHistorySchema"];

export type OverviewStats = components["schemas"]["OverviewStats"];
export type LowStockProduct = components["schemas"]["LowStockProduct"];

export type StorageStats = components["schemas"]["StorageStats"];
export type CategoryStats = components["schemas"]["CategoryStats"];
export type ExpiryForecast = components["schemas"]["ExpiryForecast"];
/**
 * What needs attention, counted by one endpoint for every screen that shows
 * it, so two screens cannot count the same concept differently.
 */
export type AttentionCounts = components["schemas"]["AttentionCounts"];

// Label System Types
export type LabelPool = components["schemas"]["LabelPoolResponse"];

export type LabelPoolListResponse =
  components["schemas"]["LabelPoolListResponse"];

/**
 * The product a scan resolved to, as the scan providers assemble it.
 * `metadata` is whatever the item or the Open Food Facts lookup put under
 * `meta_data`: nutrition values, Nutri-Score, ingredient text.
 */
export interface ScannedTemplate {
  id?: string | null;
  name: string;
  brand?: string | null;
  sku?: string | null;
  uom_id?: string | null;
  category_id?: string | null;
  location_id?: string | null;
  weight_value?: number | null;
  weight_uom_id?: string | null;
  volume_value?: number | null;
  volume_uom_id?: string | null;
  /** How many days a sealed pack keeps, when the card names it. */
  shelf_life_days?: number | null;
  /** How many days a pack keeps once opened, when the card names it. */
  opened_shelf_life_days?: number | null;
  image_url?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * The scan endpoint's answer, as the contract declares it. The server types
 * its payload fields as open dicts, so screens read them through
 * {@link LabelScanView}, asserted once where the response arrives.
 */
export type LabelScanResponse = components["schemas"]["LabelScanResponse"];

/**
 * What the server puts into the open payload fields of `LabelScanResponse`:
 * `item`, `location`, `stock_summary` and `document`.
 */
export interface LabelScanView {
  status:
    | "unassigned"
    | "assigned"
    | "storage_context"
    | "archived"
    | "product_stock"
    | "document";
  label_code: string;
  /**
   * Catalog key for the line under the status, and the values it needs: a key
   * rather than a sentence, so each reader gets it in their language.
   */
  message_key?: string | null;
  message_params?: Record<string, string> | null;
  /** What a supplier's GS1 code says besides the product; empty for others. */
  expiry_date?: string | null;
  lot_name?: string | null;
  lot_unclear?: boolean;
  action:
    | "show_quick_add"
    | "show_quick_actions"
    | "set_storage_context"
    | "show_archived_info"
    | "show_stock_actions"
    | "open_document";
  /** The record a label names; `location_name` is the shelf it stands on. */
  item?: Item & { location_name?: string | null };
  location?: {
    id: string;
    name: string;
    icon: string;
    type_code?: string;
    /** An archived place answers with this set: it is named, not offered. */
    archived?: boolean;
  };
  stock_summary?: {
    total_quantity: number;
    unit: string;
    locations?: string[];
    template?: ScannedTemplate;
    /** How the product leaves a shelf: oldest best-before or oldest record first. */
    removal_strategy?: "FIFO" | "FEFO";
    items: {
      id: string;
      expiry_date: string | null;
      opened_at?: string | null;
      location: string;
      location_id?: string;
      /** The shelf's whole path, root first ("Warehouse → Rack 4 → Shelf 2"). */
      location_path?: string;
      location_code?: string | null;
      lot?: string | null;
      created_at?: string;
      quantity: number;
      reserved_quantity?: number;
      available_quantity?: number;
    }[];
  };
  quick_actions?: string[];
  context_tag?: string | null;
  /** A scanned document printout: open this document. */
  document?: {
    id: string;
    number: string;
    status: string;
    type: string;
  } | null;
  /** How to open it: continuation for an in-progress document, the floor
   *  flow (receiving/picking) for a CONFIRMED one, preview otherwise. */
  document_mode?: "continue" | "execute" | "preview" | null;
}

export type LabelAssignRequest = components["schemas"]["LabelAssignRequest"];
