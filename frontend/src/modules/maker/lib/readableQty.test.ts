import { describe, expect, it } from "vitest";
import { readableQty } from "@/modules/maker/lib/readableQty";

describe("a small amount reads in the finer unit", () => {
  it("says 18 g, not 0.018 kg", () => {
    expect(readableQty("0.0180", "kg")).toEqual({
      qty: "18",
      symbol: "g",
      finer: true,
    });
  });

  it("says 250 ml, not 0.25 l", () => {
    expect(readableQty(0.25, "l")).toMatchObject({ qty: "250", symbol: "ml" });
  });

  it("keeps a kilogram and more in kilograms", () => {
    expect(readableQty("2.4", "kg")).toEqual({
      qty: "2.4",
      symbol: "kg",
      finer: false,
    });
    expect(readableQty("1", "kg").symbol).toBe("kg");
  });

  it("keeps nothing, pieces and units with nothing finer as they are", () => {
    expect(readableQty("0", "kg").symbol).toBe("kg");
    expect(readableQty("0.5", "pcs").symbol).toBe("pcs");
    expect(readableQty(null, "kg").qty).toBe("");
  });
});
