import { describe, it, expect } from "vitest";
import {
  previewToRow,
  importedMeasure,
  composeDisplayText,
  willBeSpice,
} from "./importReviewUtils";
import type { Uom } from "@/types";

describe("previewToRow", () => {
  it("keeps the unit text it could not match, so the review can name it", () => {
    const unread = previewToRow(
      {
        name: "Soy sauce",
        quantity: 2,
        uom_id: null,
        original_unit_text: "tbsp",
      },
      0,
    );
    expect(unread.imported?.unreadUnit).toBe("tbsp");
    const read = previewToRow(
      { name: "Flour", quantity: 2, uom_id: "uom-g", original_unit_text: "g" },
      1,
    );
    expect(read.imported?.unreadUnit).toBeNull();
    expect(read.uom_id).toBe("uom-g");
  });

  it("keeps imported spice and allergen metadata", () => {
    const row = previewToRow(
      { name: "Bay leaf", quantity: 1, is_spice: true, allergens: ["mustard"] },
      0,
    );
    expect(row.is_spice).toBe(true);
    expect(row.allergens).toEqual(["mustard"]);
  });

  it("defaults metadata omitted by older previews", () => {
    const row = previewToRow({ name: "Water", quantity: 100 }, 0);
    expect(row.is_spice).toBe(false);
    expect(row.allergens).toEqual([]);
  });

  it("edits the converted amount and remembers the source's", () => {
    const row = previewToRow(
      {
        name: "black pepper",
        quantity: 0.5,
        original_quantity: 1,
        original_unit_text: "szczypta",
        unit_display: "pinch",
      },
      0,
    );
    expect(row.quantity).toBe("0.5");
    expect(row.original_unit_text).toBe("szczypta");
    expect(row.imported).toMatchObject({
      originalQuantity: 1,
      unitDisplay: "pinch",
    });
  });

  it("keeps no source measure for metric-only ingredients", () => {
    const row = previewToRow(
      { name: "parsley root", quantity: 150, unit_display: "g" },
      0,
    );
    expect(row.original_unit_text).toBeNull();
    expect(row.imported?.unitDisplay).toBeNull();
  });
});

describe("importedMeasure", () => {
  const pepper = previewToRow(
    {
      name: "black pepper",
      quantity: 0.5,
      uom_id: "uom-g",
      original_quantity: 1,
      original_unit_text: "szczypta",
      unit_display: "pinch",
    },
    0,
  );
  const line = {
    name: "black pepper",
    quantity: 0.5,
    uom_id: "uom-g",
    original_unit_text: "szczypta",
  };
  const dropped = {
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
  };

  it("words the line with the translated unit", () => {
    expect(importedMeasure(pepper.imported!, line)).toEqual({
      display_text: "black pepper - 1 pinch",
      original_quantity: 1,
      original_unit_text: "szczypta",
    });
  });

  it("follows the amount and the name as edited", () => {
    expect(
      importedMeasure(pepper.imported!, {
        ...line,
        name: "  ground cumin ",
        quantity: 1,
      }),
    ).toMatchObject({
      display_text: "ground cumin - 2 pinch",
      original_quantity: 2,
    });
  });

  it("drops the source's measure once the unit read from it is changed", () => {
    expect(
      importedMeasure(pepper.imported!, { ...line, uom_id: "uom-kg" }),
    ).toEqual(dropped);
  });

  it("keeps it when the unit was unread and one is picked", () => {
    const unread = previewToRow(
      {
        name: "Soy sauce",
        quantity: 2,
        uom_id: null,
        original_quantity: 2,
        original_unit_text: "tbsp",
      },
      0,
    );
    expect(
      importedMeasure(unread.imported!, {
        name: "Soy sauce",
        quantity: 2,
        uom_id: "uom-ml",
        original_unit_text: "tbsp",
      }),
    ).toMatchObject({ display_text: "Soy sauce - 2 tbsp" });
  });

  it("has nothing to say for a metric-only line", () => {
    const flour = previewToRow({ name: "Flour", quantity: 300 }, 0);
    expect(
      importedMeasure(flour.imported!, { name: "Flour", quantity: 300 }),
    ).toEqual(dropped);
  });
});

describe("composeDisplayText", () => {
  it("returns null when name is empty", () => {
    expect(composeDisplayText("   ", 1, "pinch")).toBeNull();
  });
});

describe("willBeSpice", () => {
  const uom = (id: string, symbol: string): Uom => ({
    id,
    name: symbol,
    symbol,
    factor: "1",
    rounding: "1",
    is_reference: false,
    is_system: false,
    category_id: "cat",
  });
  const uoms = [uom("u-g", "g"), uom("u-pcs", "pcs"), uom("u-kg", "kg")];

  it("marks a small weight or volume as seasoning", () => {
    expect(willBeSpice("5", "u-g", uoms)).toBe(true);
  });

  it("leaves a larger amount of the same unit alone", () => {
    expect(willBeSpice("15", "u-g", uoms)).toBe(false);
  });

  it("never marks a piece as seasoning by amount", () => {
    // The card no longer folds one-piece ingredients under the spices, and
    // the review's chip asks the same question, so it answers the same.
    expect(willBeSpice("1", "u-pcs", uoms)).toBe(false);
  });

  it("ignores units that are neither weight nor volume", () => {
    expect(willBeSpice("0.5", "u-kg", uoms)).toBe(false);
  });

  it("answers false without a unit or a number", () => {
    expect(willBeSpice("5", null, uoms)).toBe(false);
    expect(willBeSpice("", "u-g", uoms)).toBe(false);
  });
});
