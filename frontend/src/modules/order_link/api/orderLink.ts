import { api, type components } from "@/module-sdk";

export type PartnerLink = components["schemas"]["PartnerLink"];
export type LinkDetail = components["schemas"]["LinkDetail"];
export type LinkOrder = components["schemas"]["LinkOrder"];
export type LinkHistoryEntry = components["schemas"]["LinkHistoryEntry"];
export type LinkRow = components["schemas"]["LinkRow"];
export type LinkRowPage = components["schemas"]["PaginatedResponse_LinkRow_"];
export type SettingsOut = components["schemas"]["OrderLinkSettingsOut"];
export type SettingsIn = components["schemas"]["OrderLinkSettings"];

export interface LinkListParams {
  search?: string;
  state?: "active" | "off";
  skip: number;
  limit: number;
}

const ofPartner = (partnerId: string) =>
  `/order-link/partners/${partnerId}/link`;

export const orderLinkApi = {
  links: async (params: LinkListParams): Promise<LinkRowPage> =>
    (await api.get<LinkRowPage>("/order-link/links", { params })).data,

  partner: async (partnerId: string): Promise<PartnerLink> =>
    (await api.get<PartnerLink>(ofPartner(partnerId))).data,

  issue: async (partnerId: string, send: boolean): Promise<string> =>
    (await api.post<{ url: string }>(ofPartner(partnerId), { send })).data.url,

  copy: async (partnerId: string): Promise<string> =>
    (await api.post<{ url: string }>(`${ofPartner(partnerId)}/copy`)).data.url,

  send: async (partnerId: string): Promise<void> => {
    await api.post(`${ofPartner(partnerId)}/send`);
  },

  switchOff: async (partnerId: string): Promise<void> => {
    await api.delete(ofPartner(partnerId));
  },

  settings: async (): Promise<SettingsOut> =>
    (await api.get<SettingsOut>("/order-link/settings")).data,

  saveSettings: async (settings: SettingsIn): Promise<SettingsOut> =>
    (await api.put<SettingsOut>("/order-link/settings", settings)).data,
};
