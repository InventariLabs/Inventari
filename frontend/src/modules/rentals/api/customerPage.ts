/** The customer page a shop offers and the requests that arrive through it. */
import { api, type components } from "@/module-sdk";

export type RentalRequest = components["schemas"]["RentalRequestSchema"];
export type RequestDetail = components["schemas"]["RentalRequestDetail"];
export type RequestAnswer = components["schemas"]["RentalRequestAnswer"];
export type RequestPage =
  components["schemas"]["PaginatedResponse_RentalRequestSchema_"];
export type CatalogueSettings = components["schemas"]["CatalogueSettings"];
export type CatalogueThings = components["schemas"]["CatalogueThings"];
export type CatalogueRow = components["schemas"]["CatalogueRow"];
export type CatalogueRowsUpdate = components["schemas"]["CatalogueRowsUpdate"];

export const customerPageApi = {
  requests: async (params: {
    closed: boolean;
    limit: number;
    offset: number;
  }): Promise<RequestPage> => {
    const response = await api.get<RequestPage>("/rentals/requests", {
      params,
    });
    return response.data;
  },

  request: async (id: string): Promise<RequestDetail> => {
    const response = await api.get<RequestDetail>(`/rentals/requests/${id}`);
    return response.data;
  },

  answer: async (id: string): Promise<RequestAnswer> => {
    const response = await api.get<RequestAnswer>(
      `/rentals/requests/${id}/answer`,
    );
    return response.data;
  },

  decline: async (id: string): Promise<RequestAnswer> => {
    const response = await api.post<RequestAnswer>(
      `/rentals/requests/${id}/decline`,
    );
    return response.data;
  },

  remove: async (id: string): Promise<void> => {
    await api.delete(`/rentals/requests/${id}`);
  },

  settings: async (): Promise<CatalogueSettings> => {
    const response = await api.get<CatalogueSettings>(
      "/rentals/catalogue/settings",
    );
    return response.data;
  },

  saveSettings: async (data: CatalogueSettings): Promise<CatalogueSettings> => {
    const response = await api.put<CatalogueSettings>(
      "/rentals/catalogue/settings",
      data,
    );
    return response.data;
  },

  things: async (): Promise<CatalogueThings> => {
    const response = await api.get<CatalogueThings>(
      "/rentals/catalogue/things",
    );
    return response.data;
  },

  updateThings: async (data: CatalogueRowsUpdate): Promise<CatalogueThings> => {
    const response = await api.put<CatalogueThings>(
      "/rentals/catalogue/things",
      data,
    );
    return response.data;
  },
};
