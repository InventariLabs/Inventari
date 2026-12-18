import { describe, expect, it } from "vitest";
import { plannedYieldQty } from "./plannedYield";

describe("plannedYieldQty", () => {
  it("rounds the stored yield to the three places a run keeps", () => {
    expect(plannedYieldQty("1.3563")).toBe("1.356");
    expect(plannedYieldQty("0.7635")).toBe("0.764");
    expect(plannedYieldQty("1.55")).toBe("1.55");
  });

  it("keeps a yield too small for three places", () => {
    // Zero would say the batch makes nothing.
    expect(plannedYieldQty("0.0004")).toBe("0.0004");
    expect(plannedYieldQty("0")).toBe("0");
  });

  it("returns nothing for a missing value", () => {
    expect(plannedYieldQty(null)).toBe("");
    expect(plannedYieldQty("")).toBe("");
  });
});
