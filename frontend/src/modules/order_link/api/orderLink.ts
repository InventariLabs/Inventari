import { api, type components } from "@/module-sdk";

export type PartnerLink = components["schemas"]["PartnerLink"];
export type LinkDetail = components["schemas"]["LinkDetail"];
export type LinkRow = components["schemas"]["LinkRow"];
export type LinkRowPage = components["schemas"]["PaginatedResponse_LinkRow_"];
export type OrderLinkSettingsOut =
  components["schemas"]["OrderLinkSettingsOut"];
export type OrderLinkSettings = components["schemas"]["OrderLinkSettings"];

export interface LinkListParams {
  search?: string;
  state?: "active" | "off";
  skip: number;
  limit: number;
}

export const orderLinkApi = {
  links: async (params: LinkListParams): Promise<LinkRowPage> =>
    (await api.get<LinkRowPage>("/order-link/links", { params })).data,

  partner: async (partnerId: string): Promise<PartnerLink> =>
    (await api.get<PartnerLink>(`/order-link/partners/${partnerId}/link`)).data,

  issue: async (partnerId: string, send: boolean): Promise<string> =>
    (
      await api.post<{ url: string }>(
        `/order-link/partners/${partnerId}/link`,
        {
          send,
        },
      )
    ).data.url,

  copy: async (partnerId: string): Promise<string> =>
    (
      await api.post<{ url: string }>(
        `/order-link/partners/${partnerId}/link/copy`,
      )
    ).data.url,

  send: async (partnerId: string): Promise<void> => {
    await api.post(`/order-link/partners/${partnerId}/link/send`);
  },

  switchOff: async (partnerId: string): Promise<void> => {
    await api.delete(`/order-link/partners/${partnerId}/link`);
  },

  settings: async (): Promise<OrderLinkSettingsOut> =>
    (await api.get<OrderLinkSettingsOut>("/order-link/settings")).data,

  saveSettings: async (
    settings: OrderLinkSettings,
  ): Promise<OrderLinkSettingsOut> =>
    (await api.put<OrderLinkSettingsOut>("/order-link/settings", settings))
      .data,
};
