// Status colors for purchase orders and linked receipts, shared across the
// module.
export const STATUS_COLORS: Record<
  string,
  "default" | "secondary" | "success" | "warning" | "danger"
> = {
  DRAFT: "secondary",
  PENDING_APPROVAL: "warning",
  CONFIRMED: "success",
  CLOSED: "default",
  COMPLETED: "success",
  CANCELLED: "danger",
};
