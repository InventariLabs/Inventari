import type { Uom, UomCategory } from "@/types";

/** A unit as the unit catalogue answers with it (`UomDTO` on the wire). */
export function buildUom(overrides: Partial<Uom> = {}): Uom {
  return {
    id: "pcs",
    category_id: "unit",
    name: "Piece",
    symbol: "pcs",
    factor: "1",
    is_reference: false,
    is_system: true,
    rounding: "0.001",
    ...overrides,
  };
}

/** Millilitre and litre: a price stored per the first is quoted per the second. */
export function buildVolumeUnits(): UomCategory {
  return {
    id: "volume",
    name: "Volume",
    uoms: [
      buildUom({
        id: "ml",
        category_id: "volume",
        name: "Millilitre",
        symbol: "ml",
        is_reference: true,
      }),
      buildUom({
        id: "l",
        category_id: "volume",
        name: "Litre",
        symbol: "l",
        factor: "1000",
      }),
    ],
  };
}
