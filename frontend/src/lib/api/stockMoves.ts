/**
 * The organization's movement ledger, GET /api/v1/stock-moves. Read-only:
 * movements are recorded by the services that move stock.
 */
import axios from "axios";
import { api } from "./client";
import type { components } from "@/types/api-generated";
import { dayRangeInstants } from "@/utils/zonedDay";

export type StockMoveRow = components["schemas"]["StockMoveRowDTO"];
export type StockMovesPage =
  components["schemas"]["KeysetPaginatedResponse_StockMoveRowDTO_"];

/** Which way the goods went, read off the pair of locations. */
export type StockMoveDirection = "in" | "out" | "internal";

export interface StockMoveFilters {
  product_template_id?: string;
  /** Answers for this location and everything below it. */
  location_id?: string;
  lot_id?: string;
  reference_type?: string;
  reference_id?: string;
  user_id?: string;
  direction?: StockMoveDirection;
  /**
   * First and last day of the range ("yyyy-MM-dd"), both included: when the
   * goods moved, not when the row was written.
   */
  since?: string;
  until?: string;
  /**
   * Leave out the movements of products whose every record belongs to a
   * vertical module, as the general lists do.
   */
  exclude_module_contexts?: boolean;
  limit?: number;
  /** Where the previous page ended: its `next_cursor`. */
  cursor?: string;
}

function toParams(filters: StockMoveFilters): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [key, value] of Object.entries({
    ...filters,
    ...dayRangeInstants(filters),
  })) {
    if (value !== undefined && value !== "") params[key] = value;
  }
  return params;
}

export const stockMovesApi = {
  list: async (filters: StockMoveFilters = {}): Promise<StockMovesPage> => {
    const response = await api.get<StockMovesPage>("/stock-moves", {
      params: toParams(filters),
    });
    return response.data;
  },

  /**
   * The same question, as a spreadsheet. No paging: the file carries every
   * matching row, or the request is refused with the count and a suggestion to
   * narrow it.
   */
  exportXlsx: async (
    filters: Omit<StockMoveFilters, "limit" | "cursor"> = {},
  ): Promise<Blob> => {
    try {
      const response = await api.get("/stock-moves/export/xlsx", {
        params: {
          ...toParams(filters),
          // The screens print timestamps in the browser's zone, and the sheet
          // must agree with them.
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        responseType: "blob",
      });
      return response.data as Blob;
    } catch (error) {
      // Asking for a blob means the error body arrives as one too. Unwrapped,
      // so the reason (how many rows matched) reaches the reader.
      if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
        const text = await error.response.data.text();
        try {
          error.response.data = JSON.parse(text);
        } catch {
          error.response.data = { detail: text };
        }
      }
      throw error;
    }
  },
};
