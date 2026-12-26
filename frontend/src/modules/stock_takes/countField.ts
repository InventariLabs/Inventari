import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import { toAmount } from "@/utils/formatters";

/** Which way a counted number differs from the records, when it does. */
export type Discrepancy = "missing" | "surplus" | null;

/** Whether the row's asset is out with somebody or somewhere: not a piece
 * to look for on the shelf. */
export function isOut(line: StockTakeItem | undefined): boolean {
  return Boolean(line?.away?.out_with);
}

/** A count with what is rightly away added: the number the records are held
 * against. */
export function accountedCount(counted: number, line: StockTakeItem): number {
  // Rounded to the scale the quantity columns keep.
  return (
    Math.round((counted + (toAmount(line.away_quantity) ?? 0)) * 1000) / 1000
  );
}

/**
 * Something typed that reads as no number ("1.34.13"): the save stays disabled
 * for it, so the box has to say why instead of leaving it mute.
 */
export function isMalformedCount(counted: string): boolean {
  return counted.trim() !== "" && countedAmount(counted) === null;
}

/**
 * Nothing is not zero: a box holding no number has nothing to record, so the
 * Save waits for one (the note under the box says why when it is malformed).
 */
export function saveIsDisabled(busyOrSaved: boolean, counted: string): boolean {
  return busyOrSaved || countedAmount(counted) === null;
}

/** Whether the general note box is drawn: always on a line with no difference,
 * and on one with a difference only while a note is there to read or clear. */
export function showsGeneralNote(
  discrepancy: Discrepancy,
  note: string,
  line: StockTakeItem | undefined,
): boolean {
  return !discrepancy || note !== "" || !!line?.notes;
}

/** What the general note box is called. Beside a difference it stands over
 * the reason's own note, so it shows which of the two it is. */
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

/** The box is described by the unit beside it, and only when there is one:
 * a row with no unit leaves the description unset instead of pointing at an
 * element that is not there. */
export function blindUnitDescription(
  blindMode: boolean,
  unit: string,
  unitId: string,
): string | null {
  return blindMode && unit ? unitId : null;
}

/** What the records hold on the row's place. A unit found away from its
 * location: on this one nothing of it was expected, as the report states it. */
export function expectedOnPlace(
  line: Pick<StockTakeItem, "expected_location_id" | "system_quantity">,
) {
  return line.expected_location_id ? 0 : line.system_quantity;
}
