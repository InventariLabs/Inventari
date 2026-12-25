import { findUom } from "@/modules/shared/hooks/useUoms";
import type { Item, ItemListRow, UomCategory } from "@/types";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import { toAmount } from "@/utils/formatters";
import { isExpired } from "@/utils/helpers";

/**
 * A row of the product list: a record or, in a list asked for one row per
 * product, the record that goes first with `packs` counting all of them.
 */
export type ListRow = ItemListRow;

/** The records a row of the list stands for. */
export function recordIdsOf(row: ListRow): string[] {
  return row.packs?.ids ?? [row.id];
}

/** How many records stand behind a row. */
export function packCount(row: ListRow): number {
  return row.packs?.ids.length ?? 1;
}

/**
 * What a row is about, so that an open card outlives the record that leads it:
 * in a per-product list the product and what it is counted in, else the record.
 */
export function rowKeyOf(row: ListRow): string {
  return row.packs ? productKeyOf(row) : row.id;
}

/**
 * The kind of unit a record is counted in (pieces, weight), as the unit's own
 * category names it: pieces and kilograms of one product do not add up.
 */
export function unitKindOf(record: Item): string | undefined {
  return record.uom?.category_name;
}

/** The product a record belongs to, counted one way. */
export function productKeyOf(record: Item): string {
  return `${record.template_id ?? record.id}:${unitKindOf(record)}`;
}

/** Whether a row stands for more than one record. */
export function hasSeveralPacks(row: ListRow): boolean {
  return packCount(row) > 1;
}

/** The amount a row speaks for: all of its packs, else the record's own. */
export function rowAmount(row: ListRow): ListRow["quantity"] {
  return row.packs && hasSeveralPacks(row) ? row.packs.quantity : row.quantity;
}

/**
 * A product's packs in the order to use them: the nearest date first, the
 * undated last, and among equals the one that arrived earlier.
 */
export function inUseOrder(packs: Item[]): Item[] {
  const date = (pack: Item) => effectiveExpiry(pack) ?? "9999-99-99";
  return [...packs].sort(
    (a, b) =>
      date(a).localeCompare(date(b)) ||
      a.created_at.localeCompare(b.created_at),
  );
}

/** The pack to eat first of packs in use order: one past its date never is. */
export function eatFirstOf(packs: Item[]): Item | null {
  return (
    packs.find((pack) => {
      const date = effectiveExpiry(pack);
      return date !== null && !isExpired(date);
    }) ?? null
  );
}

/** All the packs together, counted in the unit named. */
export function packTotal(
  packs: Item[],
  uoms: UomCategory[] | undefined,
  uomId: string | null | undefined,
): number {
  const factor = (id: string | null | undefined) =>
    toAmount(findUom(uoms, id)?.factor) ?? 1;
  const sum = packs.reduce(
    (total, pack) =>
      total + (toAmount(pack.quantity) ?? 0) * factor(pack.uom_id),
    0,
  );
  return Math.round((sum / factor(uomId)) * 1000) / 1000;
}

/**
 * A price is asked for the whole pack and kept per unit, to the precision the
 * server stores.
 */
export function pricePerUnit(price: number, quantity: number): number {
  return Math.round((price / quantity) * 1e6) / 1e6;
}

/** What a whole pack cost, to the cent. */
export function pricePerPack(perUnit: number, quantity: number): number {
  return Math.round(perUnit * quantity * 100) / 100;
}
