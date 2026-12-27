import type { components } from "@/types/api-generated";

/**
 * Reasons for corrections, returns and write-offs: the backend's enums
 * (`reason_codes.py`) in picker order. The note is required when the code is
 * "Other" (`ReasonCodeField`).
 */
export type CorrectionReasonCode =
  components["schemas"]["CorrectionReasonCode"];
export type ReturnReasonCode = components["schemas"]["ReturnReasonCode"];
export type ScrapReasonCode = components["schemas"]["ScrapReasonCode"];

export const CORRECTION_REASON_CODES: CorrectionReasonCode[] = [
  "WRONG_QUANTITY",
  "WRONG_PRODUCT",
  "WRONG_PRICE",
  "DATA_ENTRY_ERROR",
  "OTHER",
];

export const RETURN_REASON_CODES: ReturnReasonCode[] = [
  "DAMAGED",
  "WRONG_ITEM",
  "QUALITY",
  "NOT_NEEDED",
  "OTHER",
];

export const SCRAP_REASON_CODES: ScrapReasonCode[] = [
  "DAMAGED",
  "EXPIRED",
  "QUALITY",
  "OTHER",
];
