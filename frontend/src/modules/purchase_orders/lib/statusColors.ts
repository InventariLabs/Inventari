// Shared purchase-order / linked-receipt status → Badge variant mapping.
// Single source of truth so status colors stay consistent across the module.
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
