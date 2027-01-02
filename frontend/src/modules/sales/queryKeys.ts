/**
 * React Query keys of the sales module. All start with `sales`, and the object is named
 * `queryKeys`, so the invalidation gate sees one root for the module's writes.
 */
export const queryKeys = {
  sales: {
    all: ["sales"] as const,
    start: () => ["sales", "start"] as const,
    orders: (params: Record<string, unknown>) =>
      ["sales", "orders", params] as const,
    order: (id: string) => ["sales", "order", id] as const,
    preview: (partnerId: string, currency: string, lines: unknown[]) =>
      ["sales", "preview", partnerId, currency, lines] as const,
    payments: (orderId: string) => ["sales", "payments", orderId] as const,
    prices: (params: Record<string, unknown>) =>
      ["sales", "prices", params] as const,
    priceLists: () => ["sales", "price-lists"] as const,
    terms: (partnerId: string) => ["sales", "terms", partnerId] as const,
    partnerSales: (partnerId: string) =>
      ["sales", "partner", partnerId] as const,
    report: (period: Record<string, unknown>) =>
      ["sales", "report", period] as const,
    held: (partnerId: string, params: Record<string, unknown>) =>
      ["sales", "partner", partnerId, "held", params] as const,
    asLastTime: (partnerId: string) =>
      ["sales", "as-last-time", partnerId] as const,
    products: (partnerId: string, q: string, currency = "") =>
      ["sales", "products", partnerId, q, currency] as const,
    rate: (currency: string) => ["sales", "rate", currency] as const,
    settings: () => ["sales", "settings"] as const,
    supply: (
      productId: string,
      locationId: string,
      partnerId = "",
      wantedOn = "",
    ) =>
      ["sales", "supply", productId, locationId, partnerId, wantedOn] as const,
    standing: (partnerId: string) => ["sales", "standing", partnerId] as const,
  },
};
