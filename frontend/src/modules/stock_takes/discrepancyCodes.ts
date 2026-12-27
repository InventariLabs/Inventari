import type { components } from "@/types/api-generated";

/**
 * The backend's list (`stock_takes/models.py`) in the picker's order: shelf
 * reasons first, "records were wrong" next, the catch-all last.
 */
export type StockTakeDiscrepancyCode =
  components["schemas"]["StockTakeDiscrepancyCode"];

export const DISCREPANCY_REASON_CODES: StockTakeDiscrepancyCode[] = [
  "DAMAGE",
  "EXPIRED",
  "LOSS",
  "WRONG_LOCATION",
  "WRONG_UNIT",
  "MISCOUNT",
  "SYSTEM_ERROR",
  "OTHER",
];

/** Each reason's words. A code the backend adds fails the build here. */
export const DISCREPANCY_REASON_KEYS = {
  DAMAGE: "stock_takes:reasons.discrepancy.codes.DAMAGE",
  EXPIRED: "stock_takes:reasons.discrepancy.codes.EXPIRED",
  LOSS: "stock_takes:reasons.discrepancy.codes.LOSS",
  WRONG_LOCATION: "stock_takes:reasons.discrepancy.codes.WRONG_LOCATION",
  WRONG_UNIT: "stock_takes:reasons.discrepancy.codes.WRONG_UNIT",
  MISCOUNT: "stock_takes:reasons.discrepancy.codes.MISCOUNT",
  SYSTEM_ERROR: "stock_takes:reasons.discrepancy.codes.SYSTEM_ERROR",
  OTHER: "stock_takes:reasons.discrepancy.codes.OTHER",
} as const satisfies Record<StockTakeDiscrepancyCode, string>;
