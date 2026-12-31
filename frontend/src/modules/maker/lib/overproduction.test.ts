// @vitest-environment node
import { describe, expect, it } from "vitest";
import { aboveInputExtra, overproductionExtra } from "./overproduction";

describe("what a run can give", () => {
  it("names the extra over a quarter above the plan", () => {
    expect(overproductionExtra("10", "12.5")).toBeNull();
    expect(overproductionExtra("10", "12.6")).toBeCloseTo(2.6);
  });

  it("names the extra above what went into the run", () => {
    expect(aboveInputExtra("2.36", "1.85")).toBeNull();
    expect(aboveInputExtra("2.36", "2.36")).toBeNull();
    expect(aboveInputExtra("2.36", "18.5")).toBeCloseTo(16.14);
  });

  it("reads both sides at the four places the server keeps", () => {
    expect(aboveInputExtra("3.3", "3.3000000000000003")).toBeNull();
    expect(aboveInputExtra("0.9999999999999999", "1")).toBeNull();
    expect(aboveInputExtra("3.3", "4")).toBe(0.7);
    expect(overproductionExtra("1.89", "1.8900000000000001")).toBeNull();
  });

  it("says nothing without a bound to compare with", () => {
    expect(aboveInputExtra(null, "18.5")).toBeNull();
    expect(aboveInputExtra(undefined, "18.5")).toBeNull();
    expect(aboveInputExtra("0", "18.5")).toBeNull();
    expect(aboveInputExtra("2.36", "")).toBeNull();
  });
});
