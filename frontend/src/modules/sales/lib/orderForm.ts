import type { Fulfillment } from "./fulfillments";

/** What the new order form holds beside its customer and its lines. */
export interface OrderForm {
  promised: string;
  reference: string;
  address: string;
  termsDays: string;
  note: string;
  validUntil: string;
  currency: string;
  rate: string;
  urgent: boolean;
  fulfillment: Fulfillment;
}

export const EMPTY_FORM: OrderForm = {
  promised: "",
  reference: "",
  address: "",
  termsDays: "",
  note: "",
  validUntil: "",
  currency: "",
  rate: "",
  urgent: false,
  fulfillment: "pickup",
};
