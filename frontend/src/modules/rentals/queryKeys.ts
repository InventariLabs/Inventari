/**
 * React Query keys of the rentals module. All start with `rentals`, and the object is
 * named `queryKeys`, so the invalidation gate sees one root for the module's writes.
 */
export const queryKeys = {
  rentals: {
    all: ["rentals"] as const,
    today: () => ["rentals", "today"] as const,
    calendar: (
      startsAt: string,
      endsAt: string,
      model?: string,
      category?: string,
    ) =>
      [
        "rentals",
        "calendar",
        startsAt,
        endsAt,
        model ?? "",
        category ?? "",
      ] as const,
    catalogue: (startsAt: string, endsAt: string) =>
      ["rentals", "catalogue", startsAt, endsAt] as const,
    bookings: (params: Record<string, unknown>) =>
      ["rentals", "bookings", params] as const,
    booking: (id: string) => ["rentals", "booking", id] as const,
    kits: () => ["rentals", "kits"] as const,
    kit: (id: string) => ["rentals", "kit", id] as const,
    blocks: (params: Record<string, unknown>) =>
      ["rentals", "blocks", params] as const,
    bufferRules: () => ["rentals", "buffer-rules"] as const,
    assets: (search: string, category?: string) =>
      ["rentals", "assets", search, category ?? ""] as const,
    models: () => ["rentals", "models"] as const,
    categories: () => ["rentals", "categories"] as const,
    members: () => ["rentals", "members"] as const,
    priceList: () => ["rentals", "price-list"] as const,
    terms: () => ["rentals", "terms"] as const,
    requests: (closed: boolean, page = 0) =>
      ["rentals", "requests", closed, page] as const,
    request: (id: string) => ["rentals", "request", id] as const,
    requestAnswer: (id: string) => ["rentals", "request-answer", id] as const,
    catalogueSettings: () => ["rentals", "catalogue-settings"] as const,
    catalogueThings: () => ["rentals", "catalogue-things"] as const,
  },
};
