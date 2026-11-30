import { describe, expect, it } from "vitest";
import { keepsUntil } from "@/utils/shelfLife";
import { todayIso } from "@/utils/formatters";

describe("the date a product card proposes", () => {
  it("is the day it starts from plus the days the card names", () => {
    expect(keepsUntil(180, "2025-11-02")).toBe("2026-05-01");
  });

  it("crosses a month end on the calendar, not in thirty-day steps", () => {
    expect(keepsUntil(1, "2026-01-31")).toBe("2026-02-01");
  });

  it("starts from today when no day is named", () => {
    expect(keepsUntil(1)).toBe(keepsUntil(1, todayIso()));
    expect(keepsUntil(1) > todayIso()).toBe(true);
  });

  it("proposes nothing without a number, or without a day to count from", () => {
    expect(keepsUntil(null, "2025-11-02")).toBe("");
    expect(keepsUntil(undefined, "2025-11-02")).toBe("");
    expect(keepsUntil(5, "")).toBe("");
  });
});
