/**
 * React Query keys of the signed-in screens; every one starts with
 * `order_link`, so one invalidation reaches them all.
 */
export const queryKeys = {
  order_link: {
    all: ["order_link"] as const,
    links: (params: Record<string, unknown>) =>
      ["order_link", "links", params] as const,
    partner: (partnerId: string) =>
      ["order_link", "partner", partnerId] as const,
    settings: () => ["order_link", "settings"] as const,
  },
};
