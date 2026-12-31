// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  conversionForLine,
  convertedAmount,
  householdUomIds,
  metricUomIdForRow,
  namesTheIngredient,
  normalizeIngredientName,
} from "./householdUnits";
import type { UnitConversion } from "./types/nutrition-defaults";
import type { Uom } from "@/types";

const uom = (
  id: string,
  symbol: string,
  category_id: string,
  factor = "1",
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

const GRAM = uom("u-g", "g", "weight");
const KILOGRAM = uom("u-kg", "kg", "weight", "1000");
const TABLESPOON = uom("u-tbsp", "tbsp", "volume", "14.7868");
const TEASPOON = uom("u-tsp", "tsp", "volume", "4.92892");
const PINCH = uom("u-pinch", "pinch", "pinch");

const UOMS = [GRAM, KILOGRAM, TABLESPOON, TEASPOON, PINCH];

const row = (overrides: Partial<UnitConversion> = {}): UnitConversion => ({
  id: "c1",
  lang: "pl",
  ingredient_key: "maka zytnia razowa",
  ingredient_name: "Mąka żytnia razowa",
  source_unit: "łyżka",
  source_unit_symbol: "tbsp",
  metric_quantity: "9.500",
  metric_unit: "g",
  category: "dry",
  is_system: false,
  organization_id: null,
  ...overrides,
});

describe("normalizeIngredientName", () => {
  it("folds Polish diacritics and punctuation to one spelling", () => {
    expect(normalizeIngredientName("Mąka (pszenna)")).toBe("maka pszenna");
    expect(normalizeIngredientName("  MĄKA   pszenna ")).toBe("maka pszenna");
    expect(normalizeIngredientName("Łyżka")).toBe("lyzka");
  });
});

describe("namesTheIngredient", () => {
  it("matches a row that carries the qualifier the line leaves out", () => {
    expect(namesTheIngredient("Mąka (pszenna)", "mąka pszenna typ 550")).toBe(
      true,
    );
  });

  it("does not match two different goods that start alike", () => {
    expect(namesTheIngredient("Salt", "saltwater")).toBe(false);
  });
});

describe("conversionForLine", () => {
  it("finds the row for the ingredient in the selected unit", () => {
    expect(
      conversionForLine([row()], "mąka żytnia razowa", "tbsp")?.metric_quantity,
    ).toBe("9.500");
  });

  it("answers nothing for another unit or another ingredient", () => {
    expect(conversionForLine([row()], "mąka żytnia razowa", "tsp")).toBeNull();
    expect(conversionForLine([row()], "cukier", "tbsp")).toBeNull();
  });
});

describe("householdUomIds", () => {
  it("offers the units the table holds for the ingredient", () => {
    const rows = [row(), row({ id: "c2", source_unit_symbol: "tsp" })];

    expect(householdUomIds(rows, "mąka żytnia razowa", UOMS)).toEqual([
      TABLESPOON.id,
      TEASPOON.id,
    ]);
  });

  it("offers every household unit when the ingredient has no row", () => {
    const rows = [
      row(),
      row({ id: "c2", ingredient_name: "Sól", source_unit_symbol: "pinch" }),
    ];

    expect(householdUomIds(rows, "cukier", UOMS)).toEqual([
      TABLESPOON.id,
      PINCH.id,
    ]);
  });
});

describe("metricUomIdForRow", () => {
  it("names the catalogue unit the row states its amount in", () => {
    expect(metricUomIdForRow(row(), UOMS)).toBe(GRAM.id);
  });

  it("answers nothing without a row", () => {
    expect(metricUomIdForRow(null, UOMS)).toBeUndefined();
  });
});

describe("convertedAmount", () => {
  it("restates two tablespoons of flour as nineteen grams", () => {
    expect(convertedAmount("2", row(), UOMS)).toEqual({
      amount: 19,
      symbol: "g",
    });
  });

  it("reads the amount in the unit the ingredient is kept in", () => {
    expect(convertedAmount("2", row(), UOMS, "kg")).toEqual({
      amount: 0.019,
      symbol: "kg",
    });
  });

  it("shows nothing for an amount that is not a number", () => {
    expect(convertedAmount("", row(), UOMS)).toBeNull();
  });
});
