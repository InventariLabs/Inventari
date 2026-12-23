import type { components } from "@/types/api-generated";
import { api } from "@/lib/api/client";

export type ProductSearchResult = components["schemas"]["ProductSearchResult"];

/**
 * A catalogue hit always names a template — only a stock search can answer with
 * an item that was never catalogued. Callers that need a template id (putaway
 * rules, pricelists) search the catalogue and get that guarantee in the type.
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
    const response = await api.get<CatalogueSearchResult[]>(
      "/warehouse/product-search",
      { params: { q: query, limit } },
    );
    return response.data;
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
   * The stock on hand, narrowed to one location when given: a shelf is
   * exact, a zone also offers the shelves below it.
   *
   * Every result names an item, which is what a line taking goods off a shelf
   * has to reference — the stock executors move stock by record and refuse a
   * line without one. A document with no source location yet (a scrap before
   * the place is chosen) searches the organization; once the place is chosen,
   * the record the person picks leaves from that shelf.
   *
   * `partnerId` is the partner the document serves: the places that stand at
   * any other partner are not offered, and a row at a partner's place names
   * that partner in `at_partner_name`.
   *
   * `reserved` answers instead with the matching records whose stock is all
   * reserved, which says why a search offered nothing.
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
          // Only the executors that pull across records may take a merged
          // row — a transfer moves a single record.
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
