/**
 * Asking the warehouse for goods. The routes are behind `warehouse:request`,
 * which is held without reading the warehouse, and answer only with what may be
 * asked for and with the caller's own requests.
 */
import { api } from "@/lib/api/client";
import { writeOnce } from "@/module-sdk";
import type { components } from "@/types/api-generated";

export type GoodsRequest = components["schemas"]["RequestSchema"];
export type GoodsRequestLine = components["schemas"]["RequestLine"];
export type GoodsRequestPage =
  components["schemas"]["PaginatedResponse_RequestSchema_"];
export type RequestableProduct = components["schemas"]["RequestableProduct"];
export type GoodsRequestCreate = components["schemas"]["RequestCreate"];

export const requestsApi = {
  list: async (offset: number, limit: number): Promise<GoodsRequestPage> => {
    const response = await api.get<GoodsRequestPage>("/warehouse/requests", {
      params: { offset, limit },
    });
    return response.data;
  },

  /** Products matching the search, each with what is on hand. */
  products: async (search: string): Promise<RequestableProduct[]> => {
    const response = await api.get<
      components["schemas"]["PaginatedResponse_RequestableProduct_"]
    >("/warehouse/requests/products", { params: { search } });
    return response.data.items;
  },

  create: (body: GoodsRequestCreate): Promise<GoodsRequest> =>
    writeOnce.post<GoodsRequest>("/warehouse/requests", body),
};
