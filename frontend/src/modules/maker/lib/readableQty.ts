/** The unit a small amount of a coarse unit reads in, and how many make one. */
const FINER: Record<string, { symbol: string; factor: number }> = {
  kg: { symbol: "g", factor: 1000 },
  l: { symbol: "ml", factor: 1000 },
  L: { symbol: "ml", factor: 1000 },
};

/**
 * A quantity as a cook reads it: an amount under one kilogram (or litre) in
 * grams (or millilitres) — 18 g of salt, not 0.018 kg. Other quantities, and
 * units with nothing finer, stay as they are; ``finer`` says whether it moved.
 */
export function readableQty(
  qty: string | number | null | undefined,
  symbol: string | null | undefined,
): { qty: string; symbol: string | null; finer: boolean } {
  const value = Number(qty);
  const finer = symbol ? FINER[symbol] : undefined;
  if (
    finer === undefined ||
    qty === null ||
    qty === undefined ||
    qty === "" ||
    !Number.isFinite(value) ||
    value === 0 ||
    Math.abs(value) >= 1
  ) {
    return { qty: String(qty ?? ""), symbol: symbol ?? null, finer: false };
  }
  return {
    qty: String(Number((value * finer.factor).toFixed(4))),
    symbol: finer.symbol,
    finer: true,
  };
}

/** The finer unit of ``coarse`` — grams for kilograms — or null. */
export function finerUnitOf(coarse: string | null): string | null {
  return (coarse && FINER[coarse]?.symbol) || null;
}

/**
 * The coarse unit a fine one is read in — kilograms for grams — and how many
 * of the fine one make one; null for a unit with no coarse neighbour. A price
 * for a gram is quoted per kilogram the same way a small amount reads in
 * grams: a receipt says 6.99 for a kilogram, not 0.00699 a gram.
 */
export function coarserUnitOf(
  fine: string | null | undefined,
): { symbol: string; factor: number } | null {
  if (!fine) return null;
  const found = Object.entries(FINER).find(([, unit]) => unit.symbol === fine);
  return found ? { symbol: found[0], factor: found[1].factor } : null;
}

/** What the records count for a quantity typed in the finer unit of
 *  ``coarse``: 1000 g typed for salt kept in kilograms is 1. */
export function fromFinerQty(typed: string, coarse: string): string {
  if (typed === "") return typed;
  return String(Number((Number(typed) / FINER[coarse].factor).toFixed(9)));
}
