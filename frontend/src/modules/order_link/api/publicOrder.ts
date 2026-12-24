import { publicApi, type components } from "@/module-public-sdk";

import type { WantedLine } from "../lib/wanted";

export type OrderLinkPage = components["schemas"]["OrderLinkPage"];
export type PageSeller = components["schemas"]["PageSeller"];
export type PageContent = components["schemas"]["PageContent"];
export type PageProduct = components["schemas"]["PageProduct"];
export type PageOrder = components["schemas"]["PageOrder"];
export type PageBasket = components["schemas"]["PageBasket"];
export type SentOrder = components["schemas"]["SentOrder"];

export interface OrderToSend {
  key: string;
  wanted_date: string;
  customer_reference: string | null;
  note: string | null;
  lines: WantedLine[];
  /** A waiting order withdrawn as this one is written. */
  replaces?: string;
}

const ROOT = "/public/order-link";

// The token travels in a header of its own, never in the address and never as
// `Authorization`.
const bearer = (token: string) => ({ headers: { "X-Order-Link": token } });

export const publicOrderApi = {
  page: async (token: string): Promise<OrderLinkPage> =>
    (await publicApi.get<OrderLinkPage>(`${ROOT}/page`, bearer(token))).data,

  basket: async (token: string, lines: WantedLine[]): Promise<PageBasket> =>
    (
      await publicApi.post<PageBasket>(
        `${ROOT}/basket`,
        { lines },
        bearer(token),
      )
    ).data,

  send: async (token: string, order: OrderToSend): Promise<SentOrder> =>
    (await publicApi.post<SentOrder>(`${ROOT}/orders`, order, bearer(token)))
      .data,

  withdraw: async (token: string, orderId: string): Promise<void> => {
    await publicApi.post(
      `${ROOT}/orders/${orderId}/withdraw`,
      undefined,
      bearer(token),
    );
  },

  /** One of the order's documents: `path` is what follows the order's address. */
  document: async (token: string, orderId: string, path: string) =>
    (
      await publicApi.get<Blob>(`${ROOT}/orders/${orderId}/${path}`, {
        ...bearer(token),
        responseType: "blob",
      })
    ).data,

  resend: async (token: string): Promise<void> => {
    await publicApi.post(`${ROOT}/resend`, undefined, bearer(token));
  },
};
