// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Uom, UomCategory } from "@/types";
import {
  defaultPriceUnit,
  priceUnits,
  ratePer,
  ratePerUnit,
} from "./priceRate";

describe("ratePer — the price of one unit from what was paid for an amount", () => {
  it("prices a gram of a 20 g bag bought for 2.50 at 0.125", () => {
    expect(ratePer("2.50", "20")).toBe("0.125");
  });

  it("keeps six places, so curing salt at 4 a kilogram is 0.004 a gram", () => {
    expect(ratePer("4", "1000")).toBe("0.004");
    expect(ratePer("10", "3")).toBe("3.333333");
  });

  it("keeps the grosz of a kilogram's price in the price of a gram", () => {
    expect(ratePer("6.99", "1000")).toBe("0.00699");
    expect(ratePer("7.99", "1000")).toBe("0.00799");
  });

  it("reads a whole price without padding zeros", () => {
    expect(ratePer("4", "1")).toBe("4");
  });

  it("has no rate without both numbers, or for an amount of nothing", () => {
    expect(ratePer("", "20")).toBeNull();
    expect(ratePer("2.50", "")).toBeNull();
    expect(ratePer("2.50", "0")).toBeNull();
    expect(ratePer("2.50", "-1")).toBeNull();
    expect(ratePer("-1", "20")).toBeNull();
    expect(ratePer("abc", "20")).toBeNull();
  });
});

const unit = (
  id: string,
  symbol: string,
  category_id: string,
  factor: string,
): Uom => ({
  id,
  category_id,
  name: symbol,
  symbol,
  factor,
  is_reference: factor === "1",
  is_system: true,
  rounding: "0.001",
});

const g = unit("u-g", "g", "weight", "1");
const kg = unit("u-kg", "kg", "weight", "1000");
const mg = unit("u-mg", "mg", "weight", "0.001");
const ml = unit("u-ml", "ml", "volume", "1");
const l = unit("u-l", "l", "volume", "1000");
const pcs = unit("u-pcs", "pcs", "unit", "1");
const catalogue: UomCategory[] = [
  { id: "weight", name: "Weight", uoms: [kg, g, mg] },
  { id: "volume", name: "Volume", uoms: [ml, l] },
  { id: "unit", name: "Unit", uoms: [pcs] },
];

describe("priceUnits — the units a price can be quoted in", () => {
  it("offers the units of the line's own category, smallest first", () => {
    expect(priceUnits(catalogue, "u-g").map((u) => u.symbol)).toEqual([
      "mg",
      "g",
      "kg",
    ]);
  });

  it("offers nothing for a unit the catalogue does not hold", () => {
    expect(priceUnits(catalogue, "u-unknown")).toEqual([]);
    expect(priceUnits(catalogue, null)).toEqual([]);
    expect(priceUnits(undefined, "u-g")).toEqual([]);
  });
});

describe("defaultPriceUnit — the unit a price is asked in first", () => {
  it("asks a gram line for the price of a kilogram, a millilitre line for a litre", () => {
    expect(defaultPriceUnit(catalogue, "u-g")?.id).toBe("u-kg");
    expect(defaultPriceUnit(catalogue, "u-ml")?.id).toBe("u-l");
    expect(defaultPriceUnit(catalogue, "u-mg")?.id).toBe("u-g");
  });

  it("keeps the line's own unit when its category has none a thousand times it", () => {
    expect(defaultPriceUnit(catalogue, "u-kg")?.id).toBe("u-kg");
    expect(defaultPriceUnit(catalogue, "u-pcs")?.id).toBe("u-pcs");
  });

  it("has no unit to offer for a line without one", () => {
    expect(defaultPriceUnit(catalogue, null)).toBeNull();
    expect(defaultPriceUnit(undefined, "u-g")).toBeNull();
  });
});

describe("ratePerUnit — what was paid for an amount, per another unit", () => {
  it("prices a gram of curing salt bought at 4 for 1 kg at 0.004", () => {
    expect(ratePerUnit("4", "1", kg, g)).toBe("0.004");
  });

  it("prices a kilogram of a 20 g bag bought for 2.50 at 125", () => {
    expect(ratePerUnit("2.50", "20", g, kg)).toBe("125");
  });

  it("reads the amount in its own unit when both units are one", () => {
    expect(ratePerUnit("2.50", "20", g, g)).toBe("0.125");
  });

  it("restates a stored rate per a bigger unit", () => {
    // 0.004 a gram, read as the price of one kilogram.
    expect(ratePerUnit("0.004", "1", g, kg)).toBe("4");
  });

  it("carries a kilogram's grosz to the gram and back", () => {
    expect(ratePerUnit("6.99", "1", kg, g)).toBe("0.00699");
    expect(ratePerUnit("0.00699", "1", g, kg)).toBe("6.99");
  });

  it("has no rate across categories, nor without both numbers", () => {
    expect(ratePerUnit("4", "1", kg, ml)).toBeNull();
    expect(ratePerUnit("", "1", kg, g)).toBeNull();
    expect(ratePerUnit("4", "0", kg, g)).toBeNull();
  });

  it("falls back to the amount as typed when a unit is unknown", () => {
    expect(ratePerUnit("2.50", "20", null, g)).toBe("0.125");
    expect(ratePerUnit("2.50", "20", g, null)).toBe("0.125");
  });
});
