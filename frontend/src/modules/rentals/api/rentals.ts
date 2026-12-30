import { api, getEveryPage, type components } from "@/module-sdk";

export type Booking = components["schemas"]["BookingSchema"];
export type BookingCreate = components["schemas"]["BookingCreate"];
export type BookingLineIn = components["schemas"]["BookingLineIn"];
export type BookingCheck = components["schemas"]["BookingCheckResponse"];
export type BookingCheckRequest = components["schemas"]["BookingCheckRequest"];
export type BookingListPage =
  components["schemas"]["PaginatedResponse_BookingListRow_"];
export type Calendar = components["schemas"]["CalendarResponse"];
export type CalendarGroup = components["schemas"]["CalendarGroup"];
export type CalendarBar = components["schemas"]["CalendarBar"];
export type Today = components["schemas"]["TodayResponse"];
export type TodayItem = components["schemas"]["TodayItem"];
export type Block = components["schemas"]["BlockSchema"];
export type BlockCreate = components["schemas"]["BlockCreate"];
export type BlockPage = components["schemas"]["PaginatedResponse_BlockSchema_"];
export type BufferRule = components["schemas"]["BufferRuleSchema"];
export type BufferRuleIn = components["schemas"]["BufferRuleIn"];
export type AssetOption = components["schemas"]["AssetOption"];
export type ModelOption = components["schemas"]["ModelOption"];
export type CategoryOption = components["schemas"]["CategoryOption"];
export type ReturnRequest = components["schemas"]["ReturnRequest"];
export type PickupRequest = components["schemas"]["PickupRequest"];
export type BookingStatus = Booking["status"];
export type LineCheck = components["schemas"]["LineCheck"];
export type UnitSchema = components["schemas"]["UnitSchema"];
export type ConflictDetail = components["schemas"]["ConflictDetail"];
export type Kit = components["schemas"]["KitSchema"];
export type KitListRow = components["schemas"]["KitListRow"];
export type KitCreate = components["schemas"]["KitCreate"];
export type KitMemberIn = components["schemas"]["KitMemberIn"];
export type PriceList = components["schemas"]["PriceListSchema"];
export type PriceRule = components["schemas"]["PriceRuleSchema"];
export type PriceRuleIn = components["schemas"]["PriceRuleIn"];
export type Terms = components["schemas"]["RentalTermsSchema"];
export type ClientIn = components["schemas"]["ClientIn"];
export type Client = components["schemas"]["ClientSchema"];
export type Charges = components["schemas"]["ChargesSchema"];
export type Counted = components["schemas"]["CountedSchema"];
export type CheckPrices = components["schemas"]["CheckPrices"];
export type Catalogue = components["schemas"]["CatalogueResponse"];
export type CatalogueEntry = components["schemas"]["CatalogueEntry"];
export type CatalogueUnit = components["schemas"]["CatalogueUnit"];
export type PriceIn = components["schemas"]["PriceIn"];
export type DepositReturnIn = components["schemas"]["DepositReturnIn"];
export type MoneyEvent = components["schemas"]["BookingMoneyEvent"];
export type PaperKind = "quote" | "agreement";

export interface BookingListParams {
  status?: string;
  search?: string;
  partner_id?: string;
  item_id?: string;
  /** Reserved or out, soonest first; or the rest, newest first. */
  when?: "upcoming" | "past";
  limit?: number;
  offset?: number;
}

export interface BlockListParams {
  item_id?: string;
  active_only?: boolean;
  limit?: number;
  offset?: number;
}

/** A person a booking can be made for: a partner or a member of the org. */
export interface BorrowerOption {
  id: string;
  name: string;
  email?: string | null;
}

export const rentalsApi = {
  today: async (): Promise<Today> => {
    const response = await api.get<Today>("/rentals/today");
    return response.data;
  },

  /** Everything there is to book for one window. */
  catalogue: async (params: {
    starts_at: string;
    ends_at: string;
  }): Promise<Catalogue> => {
    const response = await api.get<Catalogue>("/rentals/catalogue", { params });
    return response.data;
  },

  calendar: async (params: {
    starts_at: string;
    ends_at: string;
    model?: string;
    category_id?: string;
  }): Promise<Calendar> => {
    const response = await api.get<Calendar>("/rentals/calendar", { params });
    return response.data;
  },

  bookings: async (params?: BookingListParams): Promise<BookingListPage> => {
    const response = await api.get<BookingListPage>("/rentals/bookings", {
      params,
    });
    return response.data;
  },

  pickList: async (id: string, lang: string): Promise<Blob> => {
    const response = await api.get<Blob>(`/rentals/bookings/${id}/pick-list`, {
      params: { lang },
      responseType: "blob",
    });
    return response.data;
  },

  handoverSheet: async (id: string, lang: string): Promise<Blob> => {
    const response = await api.get<Blob>(
      `/rentals/bookings/${id}/handover-sheet`,
      { params: { lang }, responseType: "blob" },
    );
    return response.data;
  },

  kits: async (): Promise<KitListRow[]> => {
    const response = await api.get<KitListRow[]>("/rentals/kits");
    return response.data;
  },

  kit: async (id: string): Promise<Kit> => {
    const response = await api.get<Kit>(`/rentals/kits/${id}`);
    return response.data;
  },

  createKit: async (data: KitCreate): Promise<Kit> => {
    const response = await api.post<Kit>("/rentals/kits", data);
    return response.data;
  },

  updateKit: async (id: string, data: KitCreate): Promise<Kit> => {
    const response = await api.put<Kit>(`/rentals/kits/${id}`, data);
    return response.data;
  },

  deleteKit: async (id: string): Promise<void> => {
    await api.delete(`/rentals/kits/${id}`);
  },

  booking: async (id: string): Promise<Booking> => {
    const response = await api.get<Booking>(`/rentals/bookings/${id}`);
    return response.data;
  },

  createBooking: async (data: BookingCreate): Promise<Booking> => {
    const response = await api.post<Booking>("/rentals/bookings", data);
    return response.data;
  },

  check: async (data: BookingCheckRequest): Promise<BookingCheck> => {
    const response = await api.post<BookingCheck>(
      "/rentals/bookings/check",
      data,
      { readOnly: true },
    );
    return response.data;
  },

  cancel: async (id: string): Promise<Booking> => {
    const response = await api.post<Booking>(`/rentals/bookings/${id}/cancel`);
    return response.data;
  },

  pickup: async (id: string, data: PickupRequest): Promise<Booking> => {
    const response = await api.post<Booking>(
      `/rentals/bookings/${id}/pickup`,
      data,
    );
    return response.data;
  },

  returnUnits: async (id: string, data: ReturnRequest): Promise<Booking> => {
    const response = await api.post<Booking>(
      `/rentals/bookings/${id}/return`,
      data,
    );
    return response.data;
  },

  extend: async (id: string, ends_at: string): Promise<Booking> => {
    const response = await api.post<Booking>(`/rentals/bookings/${id}/extend`, {
      ends_at,
    });
    return response.data;
  },

  blocks: async (params?: BlockListParams): Promise<BlockPage> => {
    const response = await api.get<BlockPage>("/rentals/blocks", { params });
    return response.data;
  },

  createBlock: async (data: BlockCreate): Promise<Block> => {
    const response = await api.post<Block>("/rentals/blocks", data);
    return response.data;
  },

  updateBlock: async (id: string, data: BlockCreate): Promise<Block> => {
    const response = await api.patch<Block>(`/rentals/blocks/${id}`, data);
    return response.data;
  },

  deleteBlock: async (id: string): Promise<void> => {
    await api.delete(`/rentals/blocks/${id}`);
  },

  bufferRules: async (): Promise<BufferRule[]> => {
    const response = await api.get<BufferRule[]>("/rentals/buffer-rules");
    return response.data;
  },

  setBufferRule: async (data: BufferRuleIn): Promise<BufferRule> => {
    const response = await api.put<BufferRule>("/rentals/buffer-rules", data);
    return response.data;
  },

  deleteBufferRule: async (id: string): Promise<void> => {
    await api.delete(`/rentals/buffer-rules/${id}`);
  },

  assets: async (params?: {
    search?: string;
    category_id?: string;
  }): Promise<AssetOption[]> => {
    const response = await api.get<AssetOption[] | { items?: AssetOption[] }>(
      "/rentals/assets",
      { params },
    );
    const body = response.data;
    return Array.isArray(body) ? body : (body?.items ?? []);
  },

  models: async (): Promise<ModelOption[]> => {
    const response = await api.get<ModelOption[]>("/rentals/models");
    return response.data;
  },

  categories: async (): Promise<CategoryOption[]> => {
    const response = await api.get<CategoryOption[]>("/rentals/categories");
    return response.data;
  },

  priceList: async (): Promise<PriceList> => {
    const response = await api.get<PriceList>("/rentals/price-rules");
    return response.data;
  },

  setPriceRule: async (data: PriceRuleIn): Promise<PriceRule> => {
    const response = await api.put<PriceRule>("/rentals/price-rules", data);
    return response.data;
  },

  deletePriceRule: async (id: string): Promise<void> => {
    await api.delete(`/rentals/price-rules/${id}`);
  },

  terms: async (): Promise<Terms> => {
    const response = await api.get<Terms>("/rentals/terms");
    return response.data;
  },

  setTerms: async (body: string): Promise<Terms> => {
    const response = await api.put<Terms>("/rentals/terms", { body });
    return response.data;
  },

  createClient: async (data: ClientIn): Promise<Client> => {
    const response = await api.post<Client>("/rentals/clients", data);
    return response.data;
  },

  setPrice: async (id: string, data: PriceIn): Promise<Booking> => {
    const response = await api.put<Booking>(
      `/rentals/bookings/${id}/price`,
      data,
    );
    return response.data;
  },

  setPaid: async (id: string, paid: boolean): Promise<Booking> => {
    const response = paid
      ? await api.post<Booking>(`/rentals/bookings/${id}/paid`)
      : await api.delete<Booking>(`/rentals/bookings/${id}/paid`);
    return response.data;
  },

  takeDeposit: async (id: string): Promise<Booking> => {
    const response = await api.post<Booking>(`/rentals/bookings/${id}/deposit`);
    return response.data;
  },

  returnDeposit: async (
    id: string,
    data: DepositReturnIn,
  ): Promise<Booking> => {
    const response = await api.post<Booking>(
      `/rentals/bookings/${id}/deposit/return`,
      data,
    );
    return response.data;
  },

  cancelLateFee: async (id: string, reason: string): Promise<Booking> => {
    const response = await api.post<Booking>(
      `/rentals/bookings/${id}/late-fee/cancel`,
      { reason },
    );
    return response.data;
  },

  setAdditionalTerms: async (id: string, body: string): Promise<Booking> => {
    const response = await api.put<Booking>(
      `/rentals/bookings/${id}/additional-terms`,
      { body },
    );
    return response.data;
  },

  sendAgreementLink: async (id: string): Promise<Booking> => {
    const response = await api.post<Booking>(
      `/rentals/bookings/${id}/agreement/link`,
    );
    return response.data;
  },

  paper: async (id: string, kind: PaperKind, lang: string): Promise<Blob> => {
    const options = { params: { lang }, responseType: "blob" as const };
    const response =
      kind === "quote"
        ? await api.get<Blob>(`/rentals/bookings/${id}/quote`, options)
        : await api.get<Blob>(`/rentals/bookings/${id}/agreement`, options);
    return response.data;
  },

  members: async (): Promise<BorrowerOption[]> => {
    const rows = await getEveryPage<{
      id: string;
      full_name?: string | null;
      email: string;
    }>("/users/org-members");
    return rows.map((row) => ({
      id: row.id,
      name: row.full_name || row.email,
      email: row.email,
    }));
  },
};
