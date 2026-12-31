import type { components } from "@/types/api-generated";
import { api } from "@/lib/api/client";

export type ProductSearchResult = components["schemas"]["ProductSearchResult"];

/**
 * A catalogue hit always names a template; only a stock search can answer with
 * an uncatalogued item.
 */
export type CatalogueSearchResult = ProductSearchResult & {
  product_template_id: string;
};

interface QuickCreateStubPayload {
  name: string;
  barcode?: string;
}

export const documentsProductsApi = {
  productSearch: async (
    query: string,
    limit = 10,
  ): Promise<CatalogueSearchResult[]> => {
    const response = await api.get<ProductSearchResult[]>(
      "/warehouse/product-search",
      { params: { q: query, limit } },
    );
    // Asked without a location the search ranks templates, so every hit names
    // one; the filter only tells the compiler.
    return response.data.filter(
      (hit): hit is CatalogueSearchResult => !!hit.product_template_id,
    );
  },

  /** What a supplier's GS1 code says; null for any other code. */
  readGs1: async (
    code: string,
  ): Promise<components["schemas"]["ScannedGoods"] | null> => {
    const response = await api.get<
      components["schemas"]["ScannedGoods"] | null
    >("/warehouse/product-search/gs1", { params: { code } });
    return response.data;
  },

  /**
   * The stock on hand (a shelf is exact, a zone includes the shelves below);
   * every result names an item, which the executors need. With no location it
   * searches the organization. `partnerId` leaves out other partners' places
   * and names the partner in `at_partner_name`. `reserved` answers with the
   * records whose stock is all reserved, to explain an empty result.
   */
  stockSearch: async (
    query: string,
    locationId?: string | null,
    limit = 10,
    merge = false,
    partnerId?: string | null,
    reserved = false,
  ): Promise<ProductSearchResult[]> => {
    const response = await api.get<ProductSearchResult[]>(
      "/warehouse/product-search",
      {
        params: {
          q: query,
          limit,
          stock: true,
          ...(locationId ? { location_id: locationId } : {}),
          // Only for executors that pull across records, never a transfer.
          ...(merge ? { merge: true } : {}),
          ...(partnerId ? { partner_id: partnerId } : {}),
          ...(reserved ? { reserved: true } : {}),
        },
      },
    );
    return response.data;
  },

  quickCreateStub: async (
    data: QuickCreateStubPayload,
  ): Promise<ProductSearchResult> => {
    const response = await api.post<ProductSearchResult>(
      "/warehouse/product-search/quick-create",
      data,
    );
    return response.data;
  },
};
