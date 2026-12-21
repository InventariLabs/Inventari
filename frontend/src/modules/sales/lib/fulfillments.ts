/** How an order reaches the customer: delivered or collected in person. */
export const FULFILLMENTS = ["delivery", "pickup"] as const;

export type Fulfillment = (typeof FULFILLMENTS)[number];

/** The order's choice, with the delivery wording as the default. */
export function fulfillmentOf(value: string | null | undefined): Fulfillment {
  return value === "pickup" ? "pickup" : "delivery";
}

export function isPickup(value: string | null | undefined): boolean {
  return value === "pickup";
}
