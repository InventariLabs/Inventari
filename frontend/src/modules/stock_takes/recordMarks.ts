import type { TranslateFn } from "@/types/i18n";
import type { Item } from "@/types";
import type {
  CountedLocation,
  StockTake,
  StockTakeItem,
} from "@/modules/stock_takes/types/stock-takes";
import { formatDate, formatDateTime } from "@/utils/formatters";

/** Which of identical records, and when its receipt or putaway added it. */
export interface Twin {
  position: number;
  of: number;
  added: string | null;
}

/**
 * Batch and expiry: what tells records of one product on one shelf apart, on the
 * card, in its controls' names and in the scan chooser.
 */
export function recordMarks(
  t: TranslateFn,
  item: Pick<Item, "effective_expiry_date"> | undefined,
  stockTakeItem: Pick<StockTakeItem, "lot_name"> | undefined,
  /** Which of several otherwise identical records this is. */
  twin?: Twin | null,
): string[] {
  const marks: string[] = [];
  if (stockTakeItem?.lot_name) {
    marks.push(t("stock_takes:item.lot", { lot: stockTakeItem.lot_name }));
  }
  const expiry = item?.effective_expiry_date;
  if (expiry)
    marks.push(t("stock_takes:scan.expires", { date: formatDate(expiry) }));
  // Receipts into one place differ only by origin: record number and booking
  // time.
  if (twin) {
    marks.push(
      t("stock_takes:item.record", { position: twin.position, of: twin.of }),
    );
    if (twin.added)
      marks.push(
        t("stock_takes:item.added", { date: formatDateTime(twin.added) }),
      );
  }
  return marks;
}

/** Paths of the count's place and of the scanned shelf (else the whole place). */
export function countedPaths(
  stockTake: StockTake | undefined,
  shelf: CountedLocation | null,
) {
  const countPath = stockTake?.counted_locations?.find(
    (location) => location.id === stockTake.location_id,
  )?.path;
  return { countPath, countedPlace: shelf?.path ?? countPath };
}

/** A row's place, unless it is the counted one; a typed shelf code stays. */
export function rowPlace(
  line: Pick<StockTakeItem, "shelf_location"> | undefined,
  countedPlace: string | undefined,
): string | null {
  const place = line?.shelf_location;
  return place && place !== countedPlace ? place : null;
}

/** Numbers rows sharing product, batch, expiry and place by age; singletons get none. */
export function numberTwins<Id>(
  rows: { id: Id; key: string; added: string }[],
  idOrder: (a: Id, b: Id) => number,
): Map<Id, Twin> {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    groups.set(row.key, [...(groups.get(row.key) ?? []), row]);
  }
  const twinOf = new Map<Id, Twin>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    [...group]
      .sort((a, b) => a.added.localeCompare(b.added) || idOrder(a.id, b.id))
      .forEach((row, index) =>
        twinOf.set(row.id, {
          position: index + 1,
          of: group.length,
          added: row.added || null,
        }),
      );
  }
  return twinOf;
}
