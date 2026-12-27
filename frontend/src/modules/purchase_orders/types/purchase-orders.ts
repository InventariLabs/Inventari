import type { components } from "@/types/api-generated";

export type POStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "CONFIRMED"
  | "CLOSED"
  | "CANCELLED"
  | "COMPLETED";

export interface PurchaseOrderListParams {
  search?: string;
  status?: POStatus;
  /** One supplier's orders — the link the partner card follows. */
  partner_id?: string;
  limit?: number;
  offset?: number;
}

export type POLine = components["schemas"]["PurchaseOrderLineSchema"];

export type PurchaseOrder = components["schemas"]["PurchaseOrderSchema"];

export type PurchaseOrderListResponse =
  components["schemas"]["PurchaseOrderListResponse"];

/**
 * A list row: line count and per-unit sums. Lines only with `with_lines`;
 * otherwise read the order.
 */
export type PurchaseOrderRow = Omit<
  components["schemas"]["PurchaseOrderListRowSchema"],
  "lines"
>;

export type PurchaseOrderCreate = components["schemas"]["PurchaseOrderCreate"];

export type PurchaseOrderUpdate = components["schemas"]["PurchaseOrderUpdate"];

export type POSettings = components["schemas"]["POSettingsSchema"];

export type POSettingsUpdate = components["schemas"]["POSettingsUpdate"];
