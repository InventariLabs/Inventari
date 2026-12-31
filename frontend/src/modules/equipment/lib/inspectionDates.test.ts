// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addMonths, costShares, recordKey } from "./inspectionDates";

describe("inspection dates and shares", () => {
  it("counts months on, holding to the end of a shorter month", () => {
    expect(addMonths("2025-03-15", 12)).toBe("2026-03-15");
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
    expect(addMonths("2025-11-30", 3)).toBe("2026-02-28");
  });

  it("splits a visit's cost into shares that add up to it", () => {
    expect(costShares(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(costShares(0.05, 2)).toEqual([0.03, 0.02]);
  });

  it("makes a new version 4 key each time, without needing HTTPS", () => {
    const key = recordKey();
    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(recordKey()).not.toBe(key);
  });
});
