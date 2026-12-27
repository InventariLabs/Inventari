/** Settling with a partner whose place holds the organization's goods: what
 * sold leaves as one dispatch to them, and is read back per period. */
import { api } from "@/lib/api/client";
import type { components } from "@/types/api-generated";
import type { WarehouseDocument } from "@/modules/warehouse/types";

export type PartnerSold = components["schemas"]["PartnerSold"];
export type PartnerSettlementCreate =
  components["schemas"]["PartnerSettlementCreate"];

export const partnerSettlementsApi = {
  /** What sold at the partner's places, both days included. */
  sold: async (params: {
    partner_id: string;
    date_from: string;
    date_to: string;
  }): Promise<PartnerSold> => {
    const response = await api.get<PartnerSold>(
      "/warehouse/partner-settlements/sold",
      { params },
    );
    return response.data;
  },

  /** Post what sold as one dispatch; the key names the press. */
  settle: async (
    data: PartnerSettlementCreate,
    key: string,
  ): Promise<WarehouseDocument> => {
    const response = await api.post<WarehouseDocument>(
      "/warehouse/partner-settlements",
      data,
      { headers: { "Idempotency-Key": key } },
    );
    return response.data;
  },
};
