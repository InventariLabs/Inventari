/** The offered payment methods and the catalogue key each one reads as. */
export const PAYMENT_METHOD_KEYS = {
  cash: "payment.methods.cash",
  blik: "payment.methods.blik",
  card: "payment.methods.card",
  transfer: "payment.methods.transfer",
} as const;

type PaymentMethodCode = keyof typeof PAYMENT_METHOD_KEYS;

export const PAYMENT_METHOD_CODES: PaymentMethodCode[] = [
  "cash",
  "blik",
  "card",
  "transfer",
];
