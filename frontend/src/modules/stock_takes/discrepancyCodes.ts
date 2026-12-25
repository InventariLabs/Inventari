import type { components } from "@/types/api-generated";

/**
 * Why a counted quantity differs from what the system held.
 *
 * The backend owns the list (`stock_takes/models.py`); this is the generated
 * enum, in the order the picker offers it. The order is deliberate: the
 * reasons a counter meets on the shelf come first, the ones that mean "the
 * records were wrong" after them, and the escape hatch last.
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
