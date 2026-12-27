import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import { toAmount } from "@/utils/formatters";

/** Which way a counted number differs from the records, when it does. */
export type Discrepancy = "missing" | "surplus" | null;

/** The row's asset is out, so not a piece to look for on the shelf. */
export function isOut(line: StockTakeItem | undefined): boolean {
  return Boolean(line?.away?.out_with);
}

/** Count plus what is rightly away: what is held against the records. */
export function accountedCount(counted: number, line: StockTakeItem): number {
  // Rounded to the scale the quantity columns keep.
  return (
    Math.round((counted + (toAmount(line.away_quantity) ?? 0)) * 1000) / 1000
  );
}

/** Typed text that is no number ("1.34.13"): save is disabled, so the box says why. */
export function isMalformedCount(counted: string): boolean {
  return counted.trim() !== "" && countedAmount(counted) === null;
}

/** Nothing is not zero: an empty box cannot be saved. */
export function saveIsDisabled(busyOrSaved: boolean, counted: string): boolean {
  return busyOrSaved || countedAmount(counted) === null;
}

/** General note box: always without a difference; with one, only while a note is there. */
export function showsGeneralNote(
  discrepancy: Discrepancy,
  note: string,
  line: StockTakeItem | undefined,
): boolean {
  return !discrepancy || note !== "" || !!line?.notes;
}

/** Beside a difference, the name tells it apart from the reason's own note. */
export function noteNames(
  t: (key: string, options?: Record<string, unknown>) => string,
  discrepancy: Discrepancy,
  name: string,
) {
  return discrepancy
    ? {
        label: t("stock_takes:item.lineNote"),
        "aria-label": t("stock_takes:item.lineNoteFor", { name }),
      }
    : { "aria-label": t("stock_takes:item.noteFor", { name }) };
}

export function countFieldProps(
  counted: string,
  malformedId: string,
  alsoDescribedBy: string | null,
  saveError: string | null | undefined,
  saveErrorId: string,
) {
  const malformed = isMalformedCount(counted);
  const describedBy = [
    malformed ? malformedId : null,
    saveError ? saveErrorId : null,
    alsoDescribedBy,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    ...(malformed || saveError ? { "aria-invalid": true } : {}),
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
  };
}

/** Describes the box by its unit only when there is one, never by a missing element. */
export function blindUnitDescription(
  blindMode: boolean,
  unit: string,
  unitId: string,
): string | null {
  return blindMode && unit ? unitId : null;
}

/** A unit found away from its location: nothing was expected here, as in the report. */
export function expectedOnPlace(
  line: Pick<StockTakeItem, "expected_location_id" | "system_quantity">,
) {
  return line.expected_location_id ? 0 : line.system_quantity;
}
