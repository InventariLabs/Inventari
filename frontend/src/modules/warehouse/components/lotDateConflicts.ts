import { extractApiErrorCode, extractApiErrorRows } from "@/lib/errors";

/** A lot that is on record with another expiry date than the delivery states. */
export interface LotDateConflict {
  lineId: string;
  lineNumber: number;
  product: string;
  lotName: string;
  /** The date the lot is on record with. */
  known: string;
  /** The date this delivery states. */
  stated: string;
}

/**
 * The lots a `LOT_EXPIRY_CONFLICT` refusal asks about, one entry per lot:
 * a lot has one date, so one answer speaks for every line that brings it.
 * Empty for any other failure.
 */
export function lotDateConflictsFrom(error: unknown): LotDateConflict[] {
  if (extractApiErrorCode(error) !== "LOT_EXPIRY_CONFLICT") return [];
  const lots = new Map<string, LotDateConflict>();
  for (const row of extractApiErrorRows(error, "lines") ?? []) {
    const conflict = {
      lineId: String(row.line_id ?? ""),
      lineNumber: Number(row.line_number),
      product: String(row.product ?? ""),
      lotName: String(row.lot_name ?? ""),
      known: String(row.known_expiry_date ?? ""),
      stated: String(row.expiry_date ?? ""),
    };
    const lot = JSON.stringify([conflict.product, conflict.lotName]);
    if (!lots.has(lot)) lots.set(lot, conflict);
  }
  return [...lots.values()];
}
