import type { Uom, UomCategory } from "@/types";

/**
 * The price of one unit, from what was paid for an amount of it.
 *
 * People buy in packages and know what they paid, not the price of a gram:
 * a 20 g bag for 2.50 is 0.125 a gram. The rate keeps six places, the
 * precision a stored price keeps, so a kilogram's grosz or cent survives in
 * the price of a gram (6.99 for 1 kg is 0.00699), and it reads without
 * padding zeros. `null`
 * when either number is missing or not a number, or the amount is not
 * above zero, since nothing is the price of no amount.
 */
export function ratePer(paid: string, amount: string): string | null {
  if (paid.trim() === "" || amount.trim() === "") return null;
  const price = Number(paid);
  const quantity = Number(amount);
  if (!Number.isFinite(price) || !Number.isFinite(quantity)) return null;
  if (price < 0 || quantity <= 0) return null;
  return String(Number((price / quantity).toFixed(6)));
}

/** The units of the category `uomId` belongs to, smallest first. */
export function priceUnits(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): Uom[] {
  if (!categories || !uomId) return [];
  const category = categories.find((c) => c.uoms?.some((u) => u.id === uomId));
  return [...(category?.uoms ?? [])].sort(
    (a, b) => Number(a.factor) - Number(b.factor),
  );
}

/**
 * The unit a price for a line in `uomId` is asked in first.
 *
 * Nobody knows the price of a gram of salt; they know the price of a
 * kilogram. So the unit a thousand times the line's own is offered when its
 * category holds one (g → kg, ml → l), read off the factors rather than the
 * symbols, and the line's own unit otherwise (kg, pcs).
 */
export function defaultPriceUnit(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): Uom | null {
  const units = priceUnits(categories, uomId);
  const own = units.find((u) => u.id === uomId);
  if (!own) return null;
  const thousand = units.find(
    (u) => Math.abs(Number(u.factor) / Number(own.factor) - 1000) < 1e-9,
  );
  return thousand ?? own;
}

/**
 * The price of one `to` unit, from what was paid for an amount of `from`.
 *
 * The amount is converted into `to` through the factors before the rate is
 * taken, so the figure is rounded once: 4 for 1 kg is 0.004 a gram. With a
 * rate as `paid` and an amount of 1 it restates that rate per another unit.
 * Units of two categories have no rate; an unknown unit leaves the amount
 * read as typed.
 */
export function ratePerUnit(
  paid: string,
  amount: string,
  from: Uom | null,
  to: Uom | null,
): string | null {
  if (!from || !to || from.id === to.id) return ratePer(paid, amount);
  if (from.category_id !== to.category_id) return null;
  const quantity = (Number(amount) * Number(from.factor)) / Number(to.factor);
  if (!Number.isFinite(quantity)) return null;
  return ratePer(paid, String(quantity));
}
