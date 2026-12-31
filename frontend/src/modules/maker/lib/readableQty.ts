/** The unit a small amount of a coarse unit reads in, and how many make one. */
const FINER: Record<string, { symbol: string; factor: number }> = {
  kg: { symbol: "g", factor: 1000 },
  l: { symbol: "ml", factor: 1000 },
  L: { symbol: "ml", factor: 1000 },
};

/**
 * A quantity as a cook reads it: under one kilogram (or litre) in grams (or
 * millilitres), 18 g of salt rather than 0.018 kg. Other quantities, and units
 * with nothing finer, stay as they are; ``finer`` says whether it moved.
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

/** How many of *to* one *from* is, for a unit and its finer one; else null. */
export function ratioBetween(
  from: string | null,
  to: string | null,
): number | null {
  if (from === to) return 1;
  const finer = from ? FINER[from] : undefined;
  if (finer && finer.symbol === to) return finer.factor;
  const coarser = to ? FINER[to] : undefined;
  return coarser && coarser.symbol === from ? 1 / coarser.factor : null;
}

/** The finer unit of ``coarse`` (grams for kilograms), or null. */
export function finerUnitOf(coarse: string | null): string | null {
  return (coarse && FINER[coarse]?.symbol) || null;
}

/**
 * The coarse unit a fine one is priced in (kilograms for grams) and how many of
 * the fine one make one; null for a unit with no coarse neighbour. A receipt
 * says 6.99 for a kilogram, not 0.00699 a gram.
 */
export function coarserUnitOf(
  fine: string | null | undefined,
): { symbol: string; factor: number } | null {
  if (!fine) return null;
  const found = Object.entries(FINER).find(([, unit]) => unit.symbol === fine);
  return found ? { symbol: found[0], factor: found[1].factor } : null;
}

/** A quantity typed in the finer unit of ``coarse``, in ``coarse``: 1000 g
 * typed for salt kept in kilograms is 1. */
export function fromFinerQty(typed: string, coarse: string): string {
  if (typed === "") return typed;
  return String(Number((Number(typed) / FINER[coarse].factor).toFixed(9)));
}
