import type { DocumentDiscrepancyCode } from "@/modules/warehouse/types";

export const DOCUMENT_DISCREPANCY_CODES: DocumentDiscrepancyCode[] = [
  "SHORTAGE",
  "DAMAGE",
  "QUALITY_HOLD",
  "COUNT_VARIANCE",
  "SURPLUS",
  "OTHER",
];

/** The catalogue key that words each code for the reader. */
export const DISCREPANCY_CODE_LABEL_KEYS: Record<
  DocumentDiscrepancyCode,
  string
> = {
  SHORTAGE: "detail.discrepancyCodes.SHORTAGE",
  DAMAGE: "detail.discrepancyCodes.DAMAGE",
  QUALITY_HOLD: "detail.discrepancyCodes.QUALITY_HOLD",
  COUNT_VARIANCE: "detail.discrepancyCodes.COUNT_VARIANCE",
  SURPLUS: "detail.discrepancyCodes.SURPLUS",
  OTHER: "detail.discrepancyCodes.OTHER",
};

/** The codes under which a receipt may hold part of what it received back.
 *  The server refuses a held quantity under any other code. */
export const DOCUMENT_HELD_CODES: DocumentDiscrepancyCode[] = [
  "DAMAGE",
  "QUALITY_HOLD",
];

/** The reasons that can explain a picking line coming up short. A surplus
 *  or a count variance describes a receipt or a stock take, not a shelf
 *  that held less than the pick asked for. */
export const PICK_SHORTAGE_CODES: DocumentDiscrepancyCode[] = [
  "SHORTAGE",
  "DAMAGE",
  "QUALITY_HOLD",
  "OTHER",
];

/** The reasons a count that differs from its figure can have: a line that
 *  came up short was not over-delivered, and the other way round. */
export function gapCodes(isOver: boolean): DocumentDiscrepancyCode[] {
  const never: DocumentDiscrepancyCode = isOver ? "SHORTAGE" : "SURPLUS";
  return DOCUMENT_DISCREPANCY_CODES.filter((code) => code !== never);
}
