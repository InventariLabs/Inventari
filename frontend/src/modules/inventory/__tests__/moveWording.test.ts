import { describe, expect, it } from "vitest";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import type { TranslateFn } from "@/types/i18n";
import { moveQuantityText, moveSourceKind } from "../moveWording";

const t: TranslateFn = (key, options) =>
  key === "inventory:moves.cookingPutBack"
    ? "Cooking – put back"
    : key === "inventory:moves.source.recipe_picking"
      ? "Cooking"
      : typeof options?.defaultValue === "string"
        ? options.defaultValue
        : key;

const move = (overrides: Partial<StockMoveRow>): StockMoveRow =>
  ({
    id: "m1",
    organization_id: "o1",
    product_template_id: "p1",
    quantity: "0.150",
    state: "done",
    uom_symbol: "pcs",
    uom_category_name: "Unit",
    piece_measure_value: "200",
    piece_measure_symbol: "g",
    from_location_id: "l1",
    to_location_id: null,
    reference_type: "recipe_picking",
    ...overrides,
  }) as StockMoveRow;

describe("moveQuantityText", () => {
  it("reads a part of a piece in the measure the product list uses", () => {
    expect(moveQuantityText(t, move({}))).toBe("30 g");
  });

  it("keeps whole pieces as pieces", () => {
    expect(moveQuantityText(t, move({ quantity: "2.000" }))).toBe("2 pcs");
  });

  it("keeps a fraction as it is when the card says nothing about a piece", () => {
    expect(
      moveQuantityText(
        t,
        move({ piece_measure_value: null, piece_measure_symbol: null }),
      ),
    ).toBe("0.15 pcs");
  });
});

describe("moveSourceKind", () => {
  it("tells goods put back from goods taken, under one source", () => {
    const taken = move({});
    const putBack = move({ from_location_id: null, to_location_id: "l1" });

    expect(moveSourceKind(t, taken)).toBe("Cooking");
    expect(moveSourceKind(t, putBack)).toBe("Cooking – put back");
  });
});
