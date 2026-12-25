/** The payment methods a record may carry and the catalogue key each one reads as. */
export const PAYMENT_METHOD_KEYS = {
  cash: "payment.methods.cash",
  blik: "payment.methods.blik",
  card: "payment.methods.card",
  transfer: "payment.methods.transfer",
} as const;
