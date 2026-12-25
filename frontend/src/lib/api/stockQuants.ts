/**
 * What lies where, GET /api/v1/stock-quants: the authoritative stock record,
 * where `Item.quantity` on the product list is a cache. Read-only: quants move
 * through receipts, issues and counts.
 */
import { api } from "./client";
import type { components } from "@/types/api-generated";

export type StockQuantRow = components["schemas"]["StockQuantRowDTO"];
export type StockQuantsPage =
  components["schemas"]["PaginatedResponse_StockQuantRowDTO_"];

export interface StockQuantFilters {
  product_template_id?: string;
  /** Answers for this location and everything below it. */
  location_id?: string;
  lot_id?: string;
  /** Also shelves drained to zero, which show where a product has been. */
  include_empty?: boolean;
  /**
   * Matched against the product (name, brand, barcode, SKU) and the batch name.
   * On the server, because this list is paged and a filter over the loaded rows
   * would miss the rest.
   */
  search?: string;
  limit?: number;
  offset?: number;
}

export const stockQuantsApi = {
  list: async (filters: StockQuantFilters = {}): Promise<StockQuantsPage> => {
    const params: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== "") params[key] = value;
    }
    const response = await api.get<StockQuantsPage>("/stock-quants", {
      params,
    });
    return response.data;
  },
};
