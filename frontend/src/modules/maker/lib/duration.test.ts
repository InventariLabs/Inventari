import { describe, expect, it } from "vitest";
import { inUnit, toMinutes, unitOf } from "@/modules/maker/lib/duration";

describe("a step's time in minutes, hours or days", () => {
  it("reads stored minutes in the unit they fill", () => {
    expect(unitOf("14400")).toBe("days");
    expect(unitOf(720)).toBe("hours");
    expect(unitOf("10")).toBe("minutes");
    expect(unitOf(null)).toBe("minutes");
  });

  it("writes minutes as a number of the unit", () => {
    expect(inUnit("14400", "days")).toBe("10");
    expect(inUnit("90", "hours")).toBe("1.5");
    expect(inUnit(null, "days")).toBe("");
  });

  it("stores what was typed in a unit as minutes", () => {
    expect(toMinutes("10", "days")).toBe("14400");
    expect(toMinutes("1.5", "hours")).toBe("90");
    expect(toMinutes("", "hours")).toBe("");
  });
});
