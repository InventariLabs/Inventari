import type { Item, LabelScanView } from "@/types";

/** One record of a scanned product, as the scan answer lists it. */
export type ScannedRecord = NonNullable<
  LabelScanView["stock_summary"]
>["items"][number];

/** The earlier moment, with an empty one after every moment that exists. */
function byTimeThenEmpty(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return new Date(a).getTime() - new Date(b).getTime();
}

/** What of a record no document holds. */
export const freeOf = (record: ScannedRecord) =>
  record.available_quantity ?? record.quantity;

/**
 * The records standing on a shelf, in the order they are to be used: an opened pack,
 * then the earliest date, then the oldest record. The id breaks ties so the order never
 * depends on the server's. Dates lead for every product, also one whose documents draw
 * the oldest record first.
 */
export function inUseOrder(records: ScannedRecord[]): ScannedRecord[] {
  return records
    .filter(
      (record) =>
        record.quantity > 0 &&
        !record.location.toLowerCase().includes("virtual"),
    )
    .sort(
      (a, b) =>
        Number(Boolean(b.opened_at)) - Number(Boolean(a.opened_at)) ||
        byTimeThenEmpty(a.expiry_date, b.expiry_date) ||
        byTimeThenEmpty(a.created_at, b.created_at) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/** The record to take from when none is named: the first with something free. */
export const firstToUse = (records: ScannedRecord[]) =>
  inUseOrder(records).find((record) => freeOf(record) > 0);

/**
 * A record read by its id, with the free amount the scan stated: that read leaves it
 * out. The scan may be the older of the two, so never more than the record holds.
 */
export function withScannedFree(
  item: Item,
  scanned: LabelScanView | null,
): Item {
  const record = scanned?.stock_summary?.items.find((it) => it.id === item.id);
  if (!record) return item;
  const free = Math.min(freeOf(record), Number(item.quantity));
  return { ...item, available_quantity: String(free) };
}
