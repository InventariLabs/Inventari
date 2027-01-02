import { api, LONG_REQUEST_TIMEOUT_MS, type components } from "@/module-sdk";

export type Order = components["schemas"]["OrderOut"];
export type OrderLine = components["schemas"]["LineOut"];
export type OrderPage =
  components["schemas"]["KeysetPaginatedResponse_OrderRow_"];
export type OrderCreate = components["schemas"]["OrderCreate"];
export type OrderUpdate = components["schemas"]["OrderUpdate"];
export type OrderPreviewIn = components["schemas"]["OrderPreviewIn"];
export type OrderPreview = components["schemas"]["OrderPreviewOut"];
export type PreviewLine = components["schemas"]["PreviewLineOut"];
export type LineInput = components["schemas"]["OrderLineInput-Input"];
export type LineUpdate = components["schemas"]["LineUpdate"];
export type PaymentCreate = components["schemas"]["PaymentCreate"];
export type Payment = components["schemas"]["PaymentOut"];
export type Start = components["schemas"]["StartOut"];
export type StartTodo = components["schemas"]["StartTodo"];
export type PriceLine = components["schemas"]["PriceLine"];
export type PricePage = components["schemas"]["PaginatedResponse_PriceLine_"];
export type SavedBasePrice = components["schemas"]["BasePriceIn-Output"];
export type SavedCustomerPrice =
  components["schemas"]["CustomerPriceIn-Output"];
export type PriceList = components["schemas"]["PriceListOut"];
export type PriceListIn = components["schemas"]["PriceListIn"];
export type PriceRowIn = components["schemas"]["PriceRowIn"];
export type PartnerSales = components["schemas"]["PartnerSalesOut"];
export type Terms = components["schemas"]["TermsOut"];
export type TermsIn = components["schemas"]["TermsIn"];
export type SalesProductHit = components["schemas"]["SalesProductHit"];
export type InvoiceRecord = components["schemas"]["InvoiceRecordOut"];
export type InvoiceOutcome = components["schemas"]["InvoiceOutcomeIn"];
export type OrderImportResult = components["schemas"]["OrderImportResult"];
export type SalesSettings = components["schemas"]["SettingsOut"];
export type Supply = components["schemas"]["SupplyOut"];
export type SupplySource = components["schemas"]["SupplySourceOut"];
export type LinePromise = components["schemas"]["PromiseOut"];
export type PromiseChoice = components["schemas"]["PromiseInput-Input"];
export type PromiseRequest = components["schemas"]["PromiseRequest"];
export type OrderDraft = components["schemas"]["OrderDraft"];
export type OrderDraftLine = components["schemas"]["OrderDraftLine"];
export type SalesReturnRequest = components["schemas"]["SalesReturnRequest"];
export type ReturnReason = SalesReturnRequest["reason_code"];
export type StandingOrder = components["schemas"]["StandingOut"];
export type StandingOrderIn = components["schemas"]["StandingIn"];
export type StandingPage =
  components["schemas"]["PaginatedResponse_StandingOut_"];

export type SalesReport = components["schemas"]["SalesReportOut"];
export type ReportProduct = components["schemas"]["ReportProduct"];
export type ReportCustomer = components["schemas"]["ReportCustomer"];
export type AskedOrderLine = components["schemas"]["AskedOrderLine"];
export type OrderHistoryEntry = components["schemas"]["OrderHistoryEntry"];
export type Held = components["schemas"]["HeldOut"];
export type HeldLine = components["schemas"]["HeldLine"];
export type SettlementCreate = components["schemas"]["PartnerSettlementCreate"];

export interface ReportPeriod {
  date_from: string;
  date_to: string;
}

export interface HeldParams {
  location_id?: string;
  /** `<product id>:<figure>` for each product a count or a price was typed for. */
  left?: string[];
  price?: string[];
}

export interface OrderListParams {
  status?: string;
  search?: string;
  partner_id?: string;
  limit?: number;
  cursor?: string;
}

export const salesApi = {
  start: async (): Promise<Start> =>
    (await api.get<Start>("/sales/start")).data,

  orders: async (params: OrderListParams): Promise<OrderPage> =>
    (await api.get<OrderPage>("/sales/orders", { params })).data,

  order: async (id: string): Promise<Order> =>
    (await api.get<Order>(`/sales/orders/${id}`)).data,

  createOrder: async (data: OrderCreate): Promise<Order> =>
    (await api.post<Order>("/sales/orders", data)).data,

  previewOrder: async (data: OrderPreviewIn): Promise<OrderPreview> =>
    (await api.post<OrderPreview>("/sales/orders/preview", data)).data,

  updateOrder: async (id: string, data: OrderUpdate): Promise<Order> =>
    (await api.patch<Order>(`/sales/orders/${id}`, data)).data,

  confirm: async (
    id: string,
    body: { version?: number; valid_until?: string },
  ): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/confirm`, body)).data,

  reserve: async (id: string, version?: number): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/reserve`, { version })).data,

  handover: async (id: string, version?: number): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/handover`, { version })).data,

  cancel: async (
    id: string,
    body: { version?: number; reason?: string },
  ): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/cancel`, body)).data,

  close: async (
    id: string,
    body: { version?: number; reason?: string },
  ): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/close`, body)).data,

  refuse: async (
    id: string,
    body: { version?: number; reason?: string },
  ): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/refuse`, body)).data,

  addLine: async (
    id: string,
    line: LineInput,
    version?: number,
  ): Promise<Order> =>
    (
      await api.post<Order>(`/sales/orders/${id}/lines`, line, {
        params: { version },
      })
    ).data,

  updateLine: async (
    id: string,
    lineId: string,
    data: LineUpdate,
  ): Promise<Order> =>
    (await api.patch<Order>(`/sales/orders/${id}/lines/${lineId}`, data)).data,

  removeLine: async (
    id: string,
    lineId: string,
    version?: number,
  ): Promise<Order> =>
    (
      await api.delete<Order>(`/sales/orders/${id}/lines/${lineId}`, {
        params: { version },
      })
    ).data,

  supply: async (
    productId: string,
    dispatchLocationId?: string | null,
    partnerId?: string,
    wantedOn?: string,
  ): Promise<Supply> =>
    (
      await api.get<Supply>("/sales/supply", {
        params: {
          product_template_id: productId,
          dispatch_location_id: dispatchLocationId ?? undefined,
          partner_id: partnerId || undefined,
          wanted_on: wantedOn || undefined,
        },
      })
    ).data,

  orderFromSupplier: async (
    id: string,
    lineId: string,
    version: number,
  ): Promise<Order> =>
    (
      await api.post<Order>(
        `/sales/orders/${id}/lines/${lineId}/supplier-order`,
        { version },
      )
    ).data,

  returnGoods: async (id: string, data: SalesReturnRequest): Promise<Order> =>
    (await api.post<Order>(`/sales/orders/${id}/returns`, data)).data,

  standingOrders: async (partnerId: string): Promise<StandingPage> =>
    (
      await api.get<StandingPage>(
        `/sales/partners/${partnerId}/standing-orders`,
      )
    ).data,

  createStanding: async (
    partnerId: string,
    data: StandingOrderIn,
  ): Promise<StandingOrder> =>
    (
      await api.post<StandingOrder>(
        `/sales/partners/${partnerId}/standing-orders`,
        data,
      )
    ).data,

  updateStanding: async (
    id: string,
    data: StandingOrderIn,
  ): Promise<StandingOrder> =>
    (await api.put<StandingOrder>(`/sales/standing-orders/${id}`, data)).data,

  removeStanding: async (id: string): Promise<void> => {
    await api.delete(`/sales/standing-orders/${id}`);
  },

  addPromise: async (
    id: string,
    lineId: string,
    data: PromiseRequest,
  ): Promise<Order> =>
    (
      await api.post<Order>(
        `/sales/orders/${id}/lines/${lineId}/promises`,
        data,
      )
    ).data,

  removePromise: async (
    id: string,
    promiseId: string,
    version?: number,
  ): Promise<Order> =>
    (
      await api.delete<Order>(`/sales/orders/${id}/promises/${promiseId}`, {
        params: { version },
      })
    ).data,

  addPayment: async (id: string, data: PaymentCreate): Promise<Payment> =>
    (await api.post<Payment>(`/sales/orders/${id}/payments`, data)).data,

  markPaid: async (id: string, version?: number): Promise<Payment> =>
    (await api.post<Payment>(`/sales/orders/${id}/mark-paid`, { version }))
      .data,

  recordCsv: async (recordId: string): Promise<Blob> =>
    (
      await api.get<Blob>(`/sales/invoice-records/${recordId}/csv`, {
        responseType: "blob",
      })
    ).data,

  reportOutcome: async (
    recordId: string,
    body: InvoiceOutcome,
  ): Promise<InvoiceRecord> =>
    (
      await api.post<InvoiceRecord>(
        `/sales/invoice-records/${recordId}/outcome`,
        body,
      )
    ).data,

  reopenRecord: async (recordId: string): Promise<InvoiceRecord> =>
    (await api.post<InvoiceRecord>(`/sales/invoice-records/${recordId}/reopen`))
      .data,

  pdf: async (id: string): Promise<Blob> =>
    (
      await api.get<Blob>(`/sales/orders/${id}/pdf`, {
        responseType: "blob",
      })
    ).data,

  send: async (id: string): Promise<void> => {
    await api.post(`/sales/orders/${id}/send`);
  },

  rate: async (currency: string): Promise<{ exchange_rate: string | null }> =>
    (
      await api.get<{ exchange_rate: string | null }>("/sales/rate", {
        params: { currency },
      })
    ).data,

  prices: async (params: {
    scope: "base" | "list" | "customer";
    scope_id?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<PricePage> =>
    (await api.get<PricePage>("/sales/prices", { params })).data,

  setBasePrice: async (
    productId: string,
    price: string,
    version?: number,
  ): Promise<SavedBasePrice> =>
    (
      await api.put<SavedBasePrice>(`/sales/prices/base/${productId}`, {
        price,
        version,
      })
    ).data,

  /** Refused where the price has moved on from the named version. */
  removeBasePrice: async (
    productId: string,
    version?: number,
  ): Promise<void> => {
    await api.delete(`/sales/prices/base/${productId}`, {
      params: { version },
    });
  },

  setCustomerPrice: async (
    partnerId: string,
    productId: string,
    price: string,
    version?: number,
  ): Promise<SavedCustomerPrice> =>
    (
      await api.put<SavedCustomerPrice>(
        `/sales/prices/customers/${partnerId}/${productId}`,
        { price, version },
      )
    ).data,

  removeCustomerPrice: async (
    partnerId: string,
    productId: string,
    version?: number,
  ): Promise<void> => {
    await api.delete(`/sales/prices/customers/${partnerId}/${productId}`, {
      params: { version },
    });
  },

  priceLists: async (): Promise<{ items: PriceList[] }> =>
    (await api.get<{ items: PriceList[] }>("/sales/price-lists")).data,

  createPriceList: async (data: PriceListIn): Promise<PriceList> =>
    (await api.post<PriceList>("/sales/price-lists", data)).data,

  updatePriceList: async (id: string, data: PriceListIn): Promise<PriceList> =>
    (await api.patch<PriceList>(`/sales/price-lists/${id}`, data)).data,

  deletePriceList: async (id: string): Promise<void> => {
    await api.delete(`/sales/price-lists/${id}`);
  },

  addPriceRow: async (id: string, data: PriceRowIn): Promise<void> => {
    await api.post(`/sales/price-lists/${id}/rows`, data);
  },

  removePriceRow: async (id: string, rowId: string): Promise<void> => {
    await api.delete(`/sales/price-lists/${id}/rows/${rowId}`);
  },

  report: async (period: ReportPeriod): Promise<SalesReport> =>
    (await api.get<SalesReport>("/sales/report", { params: period })).data,

  reportCsv: async (period: ReportPeriod): Promise<Blob> =>
    (
      await api.get<Blob>("/sales/report.csv", {
        params: period,
        responseType: "blob",
      })
    ).data,

  held: async (partnerId: string, params: HeldParams): Promise<Held> =>
    (
      await api.get<Held>(`/sales/partners/${partnerId}/held`, {
        params,
        // `left=a&left=b`, the way the server reads a repeated parameter.
        paramsSerializer: { indexes: null },
      })
    ).data,

  /** The warehouse's own door; with sales on it writes the order and its WZ. */
  settle: async (data: SettlementCreate, press: string): Promise<void> => {
    await api.post("/warehouse/partner-settlements", data, {
      headers: { "Idempotency-Key": press },
    });
  },

  terms: async (partnerId: string): Promise<Terms | null> =>
    (await api.get<Terms | null>(`/sales/partners/${partnerId}/terms`)).data,

  saveTerms: async (partnerId: string, data: TermsIn): Promise<Terms> =>
    (await api.put<Terms>(`/sales/partners/${partnerId}/terms`, data)).data,

  partnerSales: async (partnerId: string): Promise<PartnerSales> =>
    (await api.get<PartnerSales>(`/sales/partners/${partnerId}/sales`)).data,

  asLastTime: async (partnerId: string): Promise<{ lines: LineInput[] }> =>
    (
      await api.get<{ lines: LineInput[] }>(
        `/sales/partners/${partnerId}/as-last-time`,
      )
    ).data,

  products: async (
    q: string,
    partnerId?: string,
    currency?: string,
  ): Promise<{ items: SalesProductHit[] }> =>
    (
      await api.get<{ items: SalesProductHit[] }>("/sales/products/search", {
        params: { q, partner_id: partnerId, currency },
      })
    ).data,

  settings: async (): Promise<SalesSettings> =>
    (await api.get<SalesSettings>("/sales/settings")).data,

  saveSettings: async (dispatchLocationId: string | null): Promise<void> => {
    await api.put("/sales/settings", {
      dispatch_location_id: dispatchLocationId,
    });
  },

  draftFromText: async (text: string): Promise<OrderDraft> =>
    (
      await api.post<OrderDraft>(
        "/sales/orders/draft/text",
        { text },
        { timeout: LONG_REQUEST_TIMEOUT_MS },
      )
    ).data,

  draftFromPhoto: async (file: File): Promise<OrderDraft> => {
    const form = new FormData();
    form.append("file", file);
    return (await api.post<OrderDraft>("/sales/orders/draft/photo", form)).data;
  },

  analyzeImport: async (
    file: File,
  ): Promise<{ headers: string[]; total_rows: number }> => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post<{ headers: string[]; total_rows: number }>(
        "/sales/orders/import/analyze",
        form,
      )
    ).data;
  },

  importOrders: async (
    file: File,
    mapping: Record<string, string>,
  ): Promise<OrderImportResult> => {
    const form = new FormData();
    form.append("file", file);
    form.append("mapping", JSON.stringify(mapping));
    return (await api.post<OrderImportResult>("/sales/orders/import", form))
      .data;
  },
};
